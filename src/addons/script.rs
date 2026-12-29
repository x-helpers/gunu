//! TypeScript and JavaScript of add-ons, read once when they are installed. What runs later is plain
//! JavaScript from the disk: a page never waits for this, and nothing of it stays in memory.

use std::path::Path;

use oxc::allocator::Allocator;
use oxc::ast::ast::Statement;
use oxc::codegen::Codegen;
use oxc::diagnostics::OxcDiagnostic;
use oxc::parser::Parser;
use oxc::semantic::SemanticBuilder;
use oxc::span::SourceType;
use oxc::transformer::{TransformOptions, Transformer};

use super::package::Problem;

/// Whether the engine would not understand this file as it is.
pub fn is_typescript(name: &str) -> bool {
    name.ends_with(".ts")
}

pub fn is_script(name: &str) -> bool {
    is_typescript(name) || name.ends_with(".js")
}

fn problem(name: &str, source: &str, found: &OxcDiagnostic) -> Problem {
    let place = found.labels.as_deref().and_then(<[_]>::first).map(|label| {
        let before = source.get(..label.offset()).unwrap_or(source);
        format!(":{}", before.matches('\n').count() + 1)
    });
    Problem::Script(format!("{name}{}: {}", place.unwrap_or_default(), found.message))
}

/// The JavaScript of a file, without its types. `in_page`: it runs in websites, where nothing can be
/// imported. It is also sure to be whole then: no bracket of it can close one of ours.
pub fn compile(name: &str, source: &str, in_page: bool) -> Result<String, Problem> {
    let source = source.trim_start_matches('\u{feff}');
    let typed = is_typescript(name);
    let kind = if typed { SourceType::ts() } else { SourceType::mjs() };
    let allocator = Allocator::default();
    let mut parsed = Parser::new(&allocator, source, kind).parse();
    if let Some(first) = parsed.errors.first() {
        return Err(problem(name, source, first));
    }
    if parsed.panicked {
        return Err(Problem::Script(name.to_string()));
    }
    let checked = SemanticBuilder::new().with_check_syntax_error(true).build(&parsed.program);
    if let Some(first) = checked.errors.first() {
        return Err(problem(name, source, first));
    }
    if typed {
        let scoping = checked.semantic.into_scoping();
        let done = Transformer::new(&allocator, Path::new(name), &TransformOptions::default())
            .build_with_scoping(scoping, &mut parsed.program);
        if let Some(first) = done.errors.first() {
            return Err(problem(name, source, first));
        }
    }
    if in_page {
        // `export {}` is what TypeScript leaves behind after an import of types only.
        parsed.program.body.retain(|line| {
            !matches!(line, Statement::ExportNamedDeclaration(e) if e.declaration.is_none() && e.source.is_none() && e.specifiers.is_empty())
        });
        if parsed.program.body.iter().any(Statement::is_module_declaration) {
            return Err(Problem::Script(format!("{name}: import / export")));
        }
    }
    if !typed && !in_page {
        return Ok(source.to_string());
    }
    Ok(Codegen::new().build(&parsed.program).code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn types_are_taken_out() {
        let source = "import type { X } from './x';\nenum Mode { On, Off = 4 }\ninterface A { x: X }\n\
            class Q<T> { constructor(private a: T) {} get(): T { return this.a as T } }\n\
            const q = new Q<number>(2)!; await Promise.resolve(q satisfies Q<number>);";
        let js = compile("a.ts", source, true).unwrap();
        for gone in ["interface", "private", "import", "export", "satisfies", "<number>", ": T"] {
            assert!(!js.contains(gone), "{gone}: {js}");
        }
        assert!(js.contains("this.a = a") && js.contains("await Promise"), "{js}");
    }

    #[test]
    fn a_mistake_says_where_it_is() {
        let Err(Problem::Script(what)) = compile("a.ts", "let a = 1;\nlet b: = 2;", true) else { panic!() };
        assert!(what.starts_with("a.ts:2: "), "{what}");
        assert!(matches!(compile("a.js", "let a: number = 1", true), Err(Problem::Script(_))), "types in a .js file");
        assert!(compile("a.js", "let a; let a;", true).is_err());
    }

    /// The scripts stand in a function of ours. One that closes it would run without our questions.
    #[test]
    fn no_script_gets_out_of_its_brackets() {
        for source in ["})();alert(1);(()=>{", "}}}", "/*", "`", "return 1"] {
            assert!(compile("a.js", source, true).is_err(), "{source}");
        }
        assert!(compile("a.js", "1 // the end", true).is_ok());
    }

    #[test]
    fn only_pages_of_the_addon_import() {
        for source in ["import './b.js'", "export const a = 1", "import x from 'x'; x()"] {
            assert!(compile("a.js", source, true).is_err(), "{source}");
            assert!(compile("a.js", source, false).is_ok(), "{source}");
        }
        assert_eq!(compile("a.js", "// kept as it is\n  a( )", false).unwrap(), "// kept as it is\n  a( )");
    }
}

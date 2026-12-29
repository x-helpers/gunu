//! What the linker has to write into the program for Windows.
#![cfg(all(windows, target_env = "msvc"))]

fn number(file: &[u8], at: usize, bytes: usize) -> usize {
    file[at..at + bytes].iter().rev().fold(0, |n, b| (n << 8) | *b as usize)
}

/// `DependentLoadFlags`: with it a library next to the program is never loaded in place of one of Windows.
#[test]
fn the_libraries_of_the_program_come_from_windows() {
    let file = std::fs::read(env!("CARGO_BIN_EXE_gunu")).unwrap();
    let pe = number(&file, 0x3c, 4);
    let sections = pe + 24 + number(&file, pe + 20, 2);
    let load_config = number(&file, pe + 24 + 112 + 10 * 8, 4);
    let at = (0..number(&file, pe + 6, 2))
        .map(|i| sections + i * 40)
        .find_map(|s| {
            let (size, start, place) = (number(&file, s + 16, 4), number(&file, s + 12, 4), number(&file, s + 20, 4));
            (start..start + size).contains(&load_config).then(|| load_config - start + place)
        })
        .expect("the program has a load configuration");
    assert_eq!(number(&file, at + 0x4e, 2), 0x800);
}

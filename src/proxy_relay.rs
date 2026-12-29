//! A proxy on this computer, for the engine alone. It passes each connection on as the rules of
//! [`crate::proxy`] say: straight, through an HTTP proxy or through SOCKS5, with a password if there is one.
//!
//! It starts with the first choice that needs it, so without one there is no port and no thread. It never
//! looks into what goes through: a secure page stays secure up to the site. When a server doesn't answer the
//! connection fails, and never goes around it. Names are looked up by the server, not here.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::Duration;

use base64::Engine as _;

use crate::navigation::{is_local_host, is_local_ip};
use crate::proxy::{self, Kind, Route, Server};

const HEAD_LIMIT: usize = 64 * 1024;
const ANSWER_LIMIT: Duration = Duration::from_secs(30);
const CONNECT_LIMIT: Duration = Duration::from_secs(12);
const STACK: usize = 128 * 1024;
/// Connections at the same time. A browser with many tabs has some hundred.
const MOST: usize = 1000;

struct Relay {
    port: u16,
    /// Shows that a request is one of the browser itself, and not of a page.
    secret: String,
}

struct Open {
    host: String,
    secure: bool,
    route: Route,
    ends: [TcpStream; 2],
}

static RELAY: OnceLock<Option<Relay>> = OnceLock::new();
static OPEN: Mutex<Option<HashMap<u64, Open>>> = Mutex::new(None);
static NEXT: AtomicU64 = AtomicU64::new(0);

fn open_ones<T>(look: impl FnOnce(&mut HashMap<u64, Open>) -> T) -> T {
    look(OPEN.lock().unwrap_or_else(PoisonError::into_inner).get_or_insert_default())
}

fn start() -> io::Result<Relay> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = listener.local_addr()?.port();
    thread("proxy", move || {
        for client in listener.incoming() {
            match client {
                Ok(client) if open_ones(|all| all.len()) < MOST => {
                    let _ = thread("proxy-link", move || {
                        if let Err(e) = serve(client) {
                            tracing::debug!("relay: {e}");
                        }
                    });
                }
                Ok(_) => tracing::warn!("too many connections through the relay"),
                Err(_) => std::thread::sleep(Duration::from_millis(50)),
            }
        }
    })?;
    Ok(Relay { port, secret: crate::webview::new_token() })
}

fn thread(name: &str, work: impl FnOnce() + Send + 'static) -> io::Result<()> {
    std::thread::Builder::new().name(name.into()).stack_size(STACK).spawn(work).map(|_| ())
}

fn relay() -> Option<&'static Relay> {
    RELAY.get_or_init(|| start().inspect_err(|e| tracing::error!("the relay for the proxy did not start: {e}")).ok()).as_ref()
}

/// Port 9 throws everything away: without a relay nothing loads, instead of loading without the proxy.
pub fn port() -> u16 {
    relay().map_or(9, |r| r.port)
}

pub fn address() -> String {
    format!("http://127.0.0.1:{}", port())
}

pub fn address_for_us() -> String {
    relay().map_or_else(address, |r| format!("http://browser:{}@127.0.0.1:{}", r.secret, r.port))
}

/// Ends the connections that would go another way now: a page must not go on through the old server.
pub fn routes_changed() {
    if RELAY.get().is_none() {
        return;
    }
    open_ones(|all| {
        for open in all.values().filter(|open| proxy::route(&open.host, open.secure) != open.route) {
            for end in &open.ends {
                let _ = end.shutdown(Shutdown::Both);
            }
        }
    });
}

fn bad(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what.to_string())
}

/// The lines up to the first empty one, and what came after them.
fn read_head(from: &mut TcpStream) -> io::Result<(String, Vec<u8>)> {
    let mut all = Vec::with_capacity(2048);
    let mut part = [0; 4096];
    loop {
        let count = from.read(&mut part)?;
        if count == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        let look_from = all.len().saturating_sub(3);
        all.extend_from_slice(&part[..count]);
        if let Some(end) = all[look_from..].windows(4).position(|w| w == b"\r\n\r\n") {
            let rest = all.split_off(look_from + end + 4);
            all.truncate(all.len() - 4);
            return Ok((String::from_utf8(all).unwrap_or_else(|e| e.into_bytes().iter().map(|b| *b as char).collect()), rest));
        }
        if all.len() > HEAD_LIMIT {
            return Err(bad("the request is too long"));
        }
    }
}

/// `example.com:443` or `[::1]:80`.
fn host_and_port(authority: &str, usual: u16) -> Option<(String, u16)> {
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) if !port.contains(']') => (host, port.parse().ok()?),
        _ => (authority, usual),
    };
    let host = host.trim_matches(['[', ']']);
    let fits = !host.is_empty() && host.len() <= 253 && host.bytes().all(|b| b.is_ascii_graphic() && !b"/@\\?#".contains(&b));
    (fits && port != 0).then(|| (host.to_string(), port))
}

fn authority(host: &str, port: u16) -> String {
    if host.contains(':') { format!("[{host}]:{port}") } else { format!("{host}:{port}") }
}

struct Request {
    method: String,
    /// Empty for a tunnel.
    path: String,
    host: String,
    port: u16,
    headers: String,
    /// The body, when the request says how long it is.
    length: Option<u64>,
    upgrade: bool,
    /// The browser asks for itself.
    is_ours: bool,
}

impl Request {
    fn is_tunnel(&self) -> bool {
        self.method == "CONNECT"
    }
}

fn parse(head: &str, secret: &str) -> Option<Request> {
    let (first, rest) = head.split_once("\r\n").unwrap_or((head, ""));
    let mut parts = first.split(' ');
    let (method, target) = (parts.next()?, parts.next()?);
    if parts.next().is_none_or(|version| !version.starts_with("HTTP/1.")) || parts.next().is_some() {
        return None;
    }
    let (place, path, usual) = if method == "CONNECT" {
        (target, String::new(), 443)
    } else {
        let after = target.get(..7).filter(|start| start.eq_ignore_ascii_case("http://")).and_then(|_| target.get(7..))?;
        let end = after.find(['/', '?']).unwrap_or(after.len());
        let path = after.get(end..)?;
        (after.get(..end)?, if path.starts_with('/') { path.into() } else { format!("/{path}") }, 80)
    };
    let (host, port) = host_and_port(place, usual)?;
    let mut request = Request { method: method.into(), path, host, port, headers: String::new(), length: Some(0), upgrade: false, is_ours: false };
    let ours = format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("browser:{secret}")));
    for line in rest.split("\r\n").filter(|line| !line.is_empty()) {
        let (name, value) = line.split_once(':')?;
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "proxy-authorization" => request.is_ours = value == ours,
            "proxy-connection" | "connection" | "keep-alive" => {}
            lower => {
                match lower {
                    "content-length" => request.length = Some(value.parse().ok()?),
                    "transfer-encoding" => request.length = None,
                    "upgrade" => request.upgrade = true,
                    _ => {}
                }
                request.headers += line;
                request.headers += "\r\n";
            }
        }
    }
    Some(request)
}

fn refuse(client: &mut TcpStream, status: &str) {
    let _ = write!(client, "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    // What the client still sends would make the system throw the answer away.
    let _ = client.shutdown(Shutdown::Write);
    let _ = client.set_read_timeout(Some(Duration::from_millis(300)));
    let _ = io::copy(&mut (&*client).take(HEAD_LIMIT as u64), &mut io::sink());
}

fn serve(mut client: TcpStream) -> io::Result<()> {
    client.set_nodelay(true)?;
    client.set_read_timeout(Some(ANSWER_LIMIT))?;
    client.set_write_timeout(Some(Duration::from_secs(120)))?;
    let (head, early) = read_head(&mut client)?;
    let Some(request) = relay().and_then(|r| parse(&head, &r.secret)) else {
        refuse(&mut client, "400 Bad Request");
        return Ok(());
    };
    let route = proxy::route(&request.host, request.is_tunnel());
    let server = match connect(&request, &route) {
        Ok(server) => server,
        Err(e) => {
            // Without a tunnel the engine would show our answer as the page. A connection that just ends
            // is an error of the network for it, and the person gets the page about that.
            if request.is_tunnel() {
                refuse(&mut client, "502 Bad Gateway");
            }
            return Err(e);
        }
    };
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let ends = [client.try_clone()?, server.try_clone()?];
    let open = Open { host: request.host.clone(), secure: request.is_tunnel(), route: route.clone(), ends };
    open_ones(|all| all.insert(id, open));
    // The choice can have changed while the server was asked.
    let done = if proxy::route(&request.host, request.is_tunnel()) == route {
        pass_on(client, server, &request, &route, &early)
    } else {
        Ok(())
    };
    open_ones(|all| all.remove(&id));
    done
}

/// Sends the request and then both directions until they end.
fn pass_on(mut client: TcpStream, mut server: TcpStream, request: &Request, route: &Route, early: &[u8]) -> io::Result<()> {
    let mut most = None;
    if request.is_tunnel() {
        client.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n")?;
        server.write_all(early)?;
    } else {
        let mut head = format!("{} ", request.method);
        if let Route::Through(proxy) = route
            && proxy.kind == Kind::Http
        {
            // The usual port stays out: some servers compare the address with the `Host` header.
            let place = authority(&request.host, request.port);
            head += &format!("http://{}{} HTTP/1.1\r\n", place.strip_suffix(":80").unwrap_or(&place), request.path);
            head += &login(proxy);
        } else {
            head += &format!("{} HTTP/1.1\r\n", request.path);
        }
        head += &request.headers;
        // One request for each connection: the next one can belong to another site, and so to another server.
        head += if request.upgrade { "Connection: Upgrade\r\n\r\n" } else { "Connection: close\r\n\r\n" };
        server.write_all(head.as_bytes())?;
        server.write_all(early)?;
        most = request.length.filter(|_| !request.upgrade).map(|length| length.saturating_sub(early.len() as u64));
    }
    client.set_read_timeout(None)?;
    server.set_read_timeout(None)?;
    server.set_write_timeout(Some(Duration::from_secs(120)))?;
    let (mut up_from, mut up_to) = (client.try_clone()?, server.try_clone()?);
    thread("proxy-up", move || {
        let ended = match most {
            Some(most) => io::copy(&mut (&mut up_from).take(most), &mut up_to).is_ok() && {
                // Nothing more may come. If it does, both ends close and the engine asks again.
                let more = up_from.read(&mut [0; 1]);
                let _ = up_from.shutdown(Shutdown::Both);
                more.is_ok()
            },
            None => pump(&mut up_from, &mut up_to).is_ok(),
        };
        let _ = up_to.shutdown(if ended && most.is_none() { Shutdown::Write } else { Shutdown::Both });
    })?;
    let done = pump(&mut server, &mut client);
    let _ = client.shutdown(if done.is_ok() { Shutdown::Write } else { Shutdown::Both });
    if !request.is_tunnel() || done.is_err() {
        let _ = client.shutdown(Shutdown::Both);
    }
    let _ = server.shutdown(Shutdown::Read);
    done
}

fn pump(from: &mut TcpStream, to: &mut TcpStream) -> io::Result<()> {
    let mut part = [0; 16 * 1024];
    loop {
        match from.read(&mut part) {
            Ok(0) => return Ok(()),
            Ok(count) => to.write_all(&part[..count])?,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
}

fn login(server: &Server) -> String {
    if server.user.is_empty() {
        return String::new();
    }
    let both = base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", server.user, server.password));
    format!("Proxy-Authorization: Basic {both}\r\n")
}

fn connect(request: &Request, route: &Route) -> io::Result<TcpStream> {
    let Route::Through(server) = route else {
        let only_outside = request.is_ours && !is_local_host(&request.host);
        return dial(&request.host, request.port, only_outside);
    };
    let mut link = dial(&server.host, server.port, false)?;
    link.set_read_timeout(Some(ANSWER_LIMIT))?;
    link.set_write_timeout(Some(ANSWER_LIMIT))?;
    match server.kind {
        Kind::Socks5 => socks(&mut link, server, &request.host, request.port)?,
        Kind::Http if request.is_tunnel() => {
            let place = authority(&request.host, request.port);
            link.write_all(format!("CONNECT {place} HTTP/1.1\r\nHost: {place}\r\n{}\r\n", login(server)).as_bytes())?;
            let (head, early) = read_head(&mut link)?;
            // A server speaks first in some protocols, but not in those that a browser sends through here.
            if !head.split(' ').nth(1).is_some_and(|code| code.starts_with('2')) || !early.is_empty() {
                return Err(bad(&format!("the proxy said {}", head.lines().next().unwrap_or_default())));
            }
        }
        Kind::Http => {}
    }
    Ok(link)
}

/// Whether the site answers on the way that its connections take now.
pub fn reaches(host: &str, port: u16) -> bool {
    let request = Request {
        method: "CONNECT".into(),
        path: String::new(),
        host: host.into(),
        port,
        headers: String::new(),
        length: None,
        upgrade: false,
        is_ours: true,
    };
    connect(&request, &proxy::route(host, true)).is_ok()
}

fn dial(host: &str, port: u16, only_outside: bool) -> io::Result<TcpStream> {
    let mut last = io::Error::from(io::ErrorKind::NotFound);
    let places: Vec<SocketAddr> = (host, port).to_socket_addrs()?.collect();
    if only_outside && places.iter().any(|place| is_local_ip(place.ip())) {
        return Err(bad("a name of the Internet that leads into the local network"));
    }
    for place in places {
        // The relay would ask itself without end.
        if place.ip().is_loopback() && relay().is_some_and(|r| r.port == place.port()) {
            return Err(bad("the relay itself"));
        }
        match TcpStream::connect_timeout(&place, CONNECT_LIMIT) {
            Ok(link) => {
                link.set_nodelay(true)?;
                return Ok(link);
            }
            Err(e) => last = e,
        }
    }
    Err(last)
}

/// RFC 1928, and RFC 1929 for the password.
fn socks(link: &mut TcpStream, server: &Server, host: &str, port: u16) -> io::Result<()> {
    let with_login = !server.user.is_empty();
    link.write_all(if with_login { &[5, 2, 0, 2] } else { &[5, 1, 0] })?;
    let mut answer = [0; 2];
    link.read_exact(&mut answer)?;
    match answer {
        [5, 0] => {}
        [5, 2] if with_login => {
            let mut login = vec![1, server.user.len() as u8];
            login.extend_from_slice(server.user.as_bytes());
            login.push(server.password.len() as u8);
            login.extend_from_slice(server.password.as_bytes());
            link.write_all(&login)?;
            link.read_exact(&mut answer)?;
            if answer[1] != 0 {
                return Err(bad("the SOCKS server refused the password"));
            }
        }
        _ => return Err(bad("the SOCKS server wants another way to sign in")),
    }
    let mut ask = vec![5, 1, 0];
    match host.parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => {
            ask.push(1);
            ask.extend(ip.octets());
        }
        Ok(IpAddr::V6(ip)) => {
            ask.push(4);
            ask.extend(ip.octets());
        }
        Err(_) => {
            ask.extend([3, host.len() as u8]);
            ask.extend(host.as_bytes());
        }
    }
    ask.extend(port.to_be_bytes());
    link.write_all(&ask)?;
    let mut head = [0; 4];
    link.read_exact(&mut head)?;
    if head[1] != 0 {
        return Err(bad(&format!("the SOCKS server said {}", head[1])));
    }
    // The address that it uses, which nobody needs.
    let length = match head[3] {
        1 => 4,
        4 => 16,
        3 => {
            let mut length = [0; 1];
            link.read_exact(&mut length)?;
            usize::from(length[0])
        }
        _ => return Err(bad("the SOCKS server sent something else")),
    };
    link.read_exact(&mut vec![0; length + 2])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proxy::Choice;

    /// A website that says how it was asked, once for each connection.
    fn site() -> u16 {
        serve_with(|mut client| {
            let (head, mut body) = read_head(&mut client).unwrap();
            // The body can come after the head, in a packet of its own.
            let length = head.lines().find_map(|line| line.strip_prefix("Content-Length: ")).map_or(0, |n| n.trim().parse().unwrap());
            let had = body.len();
            body.resize(length.max(had), 0);
            client.read_exact(&mut body[had..]).unwrap();
            let text = format!("{head}\n{}", String::from_utf8_lossy(&body));
            let _ = write!(client, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len());
        })
    }

    fn serve_with(answer: impl Fn(TcpStream) + Send + Sync + Clone + 'static) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for client in listener.incoming().flatten() {
                let answer = answer.clone();
                std::thread::spawn(move || answer(client));
            }
        });
        port
    }

    fn both(mut a: TcpStream, mut b: TcpStream) {
        let (mut c, mut d) = (a.try_clone().unwrap(), b.try_clone().unwrap());
        std::thread::spawn(move || {
            let _ = pump(&mut c, &mut d);
            let _ = d.shutdown(Shutdown::Write);
        });
        let _ = pump(&mut b, &mut a);
        let _ = a.shutdown(Shutdown::Both);
    }

    /// Knows `far.test`, and only with a password.
    fn socks_server(site: u16) -> u16 {
        serve_with(move |mut link| {
            let mut part = [0; 64];
            link.read_exact(&mut part[..4]).unwrap();
            link.write_all(&[5, 2]).unwrap();
            link.read_exact(&mut part[..9]).unwrap();
            let good = &part[..9] == b"\x01\x02me\x04word";
            link.write_all(&[1, u8::from(!good)]).unwrap();
            if link.read_exact(&mut part[..15]).is_err() {
                return;
            }
            assert_eq!(&part[..13], b"\x05\x01\x00\x03\x08far.test");
            link.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).unwrap();
            both(link, TcpStream::connect(("127.0.0.1", site)).unwrap());
        })
    }

    fn http_server(site: u16) -> u16 {
        serve_with(move |mut link| {
            let (head, early) = read_head(&mut link).unwrap();
            assert!(head.contains("Proxy-Authorization: Basic bWU6d29yZA=="), "{head}");
            let mut to = TcpStream::connect(("127.0.0.1", site)).unwrap();
            if head.starts_with("CONNECT tunnel.test:80 ") {
                link.write_all(b"HTTP/1.1 200 OK\r\n\r\n").unwrap();
            } else {
                to.write_all(format!("{head}\r\n\r\n").as_bytes()).unwrap();
                to.write_all(&early).unwrap();
            }
            both(link, to);
        })
    }

    fn ask(text: &str) -> String {
        let mut link = TcpStream::connect(("127.0.0.1", relay().unwrap().port)).unwrap();
        link.write_all(text.as_bytes()).unwrap();
        let mut answer = String::new();
        let _ = link.read_to_string(&mut answer);
        answer
    }

    /// One test for all of it: the choice is one for the whole program.
    #[test]
    fn each_host_goes_its_own_way() {
        proxy::TRIES_A_CHOICE.set(true);
        let site = site();
        let (socks, http) = (socks_server(site), http_server(site));
        let server = |kind: &str, port: u16, password: &str| serde_json::json!({ "type": kind, "host": "127.0.0.1", "port": port, "user": "me", "password": password });
        let choice = |last: &str| -> Choice {
            serde_json::from_value(serde_json::json!({
                "mode": "custom",
                "servers": { "socks": server("socks5", socks, "word"), "http": server("http", http, "word"),
                    "wrong": server("socks5", socks, "nope"), "gone": { "type": "http", "host": "127.0.0.1", "port": 1 } },
                "rules": [
                    { "hosts": ["far.test"], "server": "socks" }, { "hosts": ["near.test", "tunnel.test"], "server": "http" },
                    { "hosts": ["locked.test"], "server": "wrong" }, { "hosts": ["*.gone.test"], "server": "gone" },
                ],
                "otherwise": last,
            }))
            .unwrap()
        };
        proxy::choose_for_test(choice("direct"));

        let plain = ask("GET http://far.test/a?b=1 HTTP/1.1\r\nHost: far.test\r\nProxy-Connection: keep-alive\r\n\r\n");
        assert!(plain.contains("GET /a?b=1 HTTP/1.1") && !plain.contains("Proxy-") && plain.contains("Connection: close"), "{plain}");
        let plain = ask("POST http://near.test/ HTTP/1.1\r\nHost: near.test\r\nContent-Length: 4\r\n\r\nbody");
        assert!(plain.contains("POST http://near.test/ HTTP/1.1") && plain.ends_with("body"), "{plain}");
        let tunnel = ask("CONNECT tunnel.test:80 HTTP/1.1\r\n\r\nGET /inside HTTP/1.1\r\n\r\n");
        assert!(tunnel.starts_with("HTTP/1.1 200 ") && tunnel.contains("GET /inside"), "{tunnel}");
        let own = ask(&format!("GET http://localhost:{site}/ HTTP/1.1\r\nHost: x\r\n\r\n"));
        assert!(own.contains("GET / HTTP/1.1"), "{own}");

        for host in ["locked.test", "a.gone.test"] {
            assert_eq!(ask(&format!("GET http://{host}/ HTTP/1.1\r\n\r\n")), "", "{host} went around its server");
            assert!(ask(&format!("CONNECT {host}:443 HTTP/1.1\r\n\r\n")).starts_with("HTTP/1.1 502 "), "{host} went around its server");
        }
        for wrong in ["GET / HTTP/1.1\r\n\r\n", "GET https://a.test/ HTTP/1.1\r\n\r\n", "hello\r\n\r\n", "CONNECT :1 HTTP/1.1\r\n\r\n"] {
            assert!(ask(wrong).starts_with("HTTP/1.1 400 "), "{wrong}");
        }
        let itself = relay().unwrap().port;
        assert_eq!(ask(&format!("GET http://127.0.0.1:{itself}/ HTTP/1.1\r\n\r\n")), "");

        // Our own requests: the same way, with the servers' names looked up far away.
        let config = ureq::Agent::config_builder().proxy(proxy::for_own_requests()).build();
        let text = crate::outside::Guard::new("https://far.test/").agent(config).get("http://far.test/own").call();
        let text = text.unwrap().body_mut().read_to_string().unwrap();
        assert!(text.contains("GET /own"), "{text}");

        // A tunnel ends when its host goes another way, and one that stays doesn't.
        let tunnel = |host: &str| {
            let mut link = TcpStream::connect(("127.0.0.1", itself)).unwrap();
            write!(link, "CONNECT {host}:80 HTTP/1.1\r\n\r\n").unwrap();
            read_head(&mut link).unwrap();
            link.set_read_timeout(Some(Duration::from_millis(400))).unwrap();
            link
        };
        let (mut stays, mut goes) = (tunnel("tunnel.test"), tunnel("far.test"));
        let Choice::Custom(_) = choice("direct") else { panic!() };
        let mut other = serde_json::to_value(choice("direct")).unwrap();
        other["rules"][0]["server"] = "gone".into();
        proxy::choose_for_test(serde_json::from_value(other).unwrap());
        assert_eq!(goes.read(&mut [0; 1]).unwrap_or(0), 0);
        assert!(stays.read(&mut [0; 1]).is_err_and(|e| e.kind() == io::ErrorKind::WouldBlock || e.kind() == io::ErrorKind::TimedOut));
    }

    #[test]
    fn addresses_are_taken_apart() {
        assert_eq!(host_and_port("a.test:81", 80), Some(("a.test".into(), 81)));
        assert_eq!(host_and_port("[::1]", 80), Some(("::1".into(), 80)));
        assert_eq!(host_and_port("[::1]:81", 80), Some(("::1".into(), 81)));
        for wrong in ["", ":1", "a:0", "a:x", "me@a.test:1", "a b:1"] {
            assert_eq!(host_and_port(wrong, 80), None, "{wrong}");
        }
        assert_eq!(authority("::1", 81), "[::1]:81");
    }
}

//! Does a port answer like a web server, and over which protocol?
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};

/// Sends one request and returns the status code of the answer.
fn ask(mut stream: impl Read + Write, port: u16, until: Instant) -> Option<u16> {
    write!(stream, "GET / HTTP/1.1\r\nHost: localhost:{port}\r\nAccept: text/html,*/*\r\nConnection: close\r\n\r\n").ok()?;
    let mut head = [0; 12]; // "HTTP/1.1 200"
    let mut got = 0;
    while got < head.len() {
        match stream.read(&mut head[got..]) {
            Ok(count) if count > 0 && Instant::now() < until => got += count,
            _ => return None,
        }
    }
    std::str::from_utf8(&head).ok()?.strip_prefix("HTTP/1.")?.get(2..)?.parse().ok()
}

fn connect(address: SocketAddr, timeout: Duration) -> Option<TcpStream> {
    let stream = TcpStream::connect_timeout(&address, timeout).ok()?;
    stream.set_read_timeout(Some(timeout)).ok()?;
    stream.set_write_timeout(Some(timeout)).ok()?;
    Some(stream)
}

pub fn probe_web(address: SocketAddr, timeout: Duration) -> Option<&'static str> {
    let until = Instant::now() + timeout;
    let plain = connect(address, timeout).and_then(|stream| ask(stream, address.port(), until));
    // Many HTTPS servers answer plain HTTP with 400 to say "use HTTPS here".
    if plain.is_some_and(|status| status != 400) {
        return Some("http");
    }
    // Only finds out whether TLS answers. Nothing is read or trusted here.
    let secure = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()
        .ok()?;
    let until = Instant::now() + timeout;
    let answered = connect(address, timeout)
        .and_then(|stream| secure.connect("localhost", stream).ok())
        .and_then(|stream| ask(stream, address.port(), until));
    if answered.is_some() { Some("https") } else { plain.map(|_| "http") }
}

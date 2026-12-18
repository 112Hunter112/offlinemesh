//! Run from the repo root after :desktop:installDist. No crates, Android changes or downloads.
use std::{
    env,
    fs::{self, File},
    io::{self, Read, Write},
    net::{TcpListener, TcpStream},
    path::Path,
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

struct Nodes(Vec<Child>);
impl Drop for Nodes {
    fn drop(&mut self) {
        for p in &mut self.0 {
            drop(p.stdin.take());
            let until = Instant::now() + Duration::from_secs(4);
            while matches!(p.try_wait(), Ok(None)) && Instant::now() < until {
                thread::sleep(Duration::from_millis(50));
            }
            let _ = p.kill();
            let _ = p.wait();
        }
    }
}

fn ready(port: u16, log: &str) -> io::Result<bool> {
    let text = fs::read_to_string(log)?;
    let Some(id) = text
        .lines()
        .find_map(|l| l.strip_prefix("node ")?.split_whitespace().next())
    else {
        return Ok(false);
    };
    let mut s = TcpStream::connect(("127.0.0.1", port))?;
    s.set_read_timeout(Some(Duration::from_secs(2)))?;
    write!(
        s,
        "GET /api/snapshot HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    )?;
    let mut response = String::new();
    s.take(1_000_000).read_to_string(&mut response)?;
    Ok(response.contains(&format!("\"id\":\"{id}\"")))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let n: u16 = env::args().nth(1).unwrap_or_else(|| "4".into()).parse()?;
    if !(3..=10).contains(&n) {
        return Err("Choose 3 to 10 nodes".into());
    }
    let lib = "desktop/build/install/desktop/lib";
    if !Path::new(lib).join("desktop.jar").exists() {
        return Err("Run gradlew :desktop:installDist first".into());
    }
    for base in [8181, 9181] {
        for i in 0..n {
            TcpListener::bind(("127.0.0.1", base + i))
                .map_err(|e| format!("Port {} unavailable: {e}", base + i))?;
        }
    }
    fs::create_dir_all(".mesh-sim")?;
    let mut nodes = Nodes(Vec::new());
    for i in 0..n {
        let label = (b'A' + i as u8) as char;
        let data = format!(".mesh-sim/{label}");
        let log = File::create(format!("{data}.log"))?;
        let java = env::var_os("JAVA_HOME")
            .map(|h| {
                Path::new(&h)
                    .join("bin")
                    .join(if cfg!(windows) { "java.exe" } else { "java" })
            })
            .filter(|p| p.is_file())
            .unwrap_or_else(|| "java".into());
        let mut cmd = Command::new(java);
        cmd.args([
            "-Xmx96m",
            "-cp",
            &format!("{lib}/*"),
            "mesh.desktop.MainKt",
            "--local-only",
            "--data",
            &data,
            "--ui-port",
            &(8181 + i).to_string(),
            "--listen",
            &(9181 + i).to_string(),
        ])
        .stdin(Stdio::piped())
        .stderr(log.try_clone()?)
        .stdout(log);
        if i > 0 {
            cmd.args(["--peer", &format!("127.0.0.1:{}", 9180 + i)]);
        }
        nodes.0.push(cmd.spawn()?);
    }
    let deadline = Instant::now() + Duration::from_secs(60);
    for (i, node) in nodes.0.iter_mut().enumerate() {
        let label = (b'A' + i as u8) as char;
        let port = 8181 + i as u16;
        let log = format!(".mesh-sim/{label}.log");
        while !ready(port, &log).unwrap_or(false) {
            if node.try_wait()?.is_some() || Instant::now() > deadline {
                return Err(format!("Node {label} failed, see {log}").into());
            }
            thread::sleep(Duration::from_millis(250));
        }
        println!("{label}  http://127.0.0.1:{port}");
    }
    println!("Ready. Press Enter to stop all nodes.");
    io::stdin().read_line(&mut String::new())?;
    Ok(())
}

use crate::classify::*;
use crate::process::*;
use crate::project::find_project;
use crate::scan::*;
use crate::settings::{Place, Saved, Store, Theme, parse};
use crate::stop::*;
use std::fs;
use std::path::PathBuf;

fn tree() -> Parents {
    [(1, 0), (10, 1), (11, 10), (12, 11), (13, 11)].into()
}

fn scratch(name: &str) -> PathBuf {
    let folder = std::env::temp_dir().join(format!("portpane-test-{name}-{}", std::process::id()));
    fs::create_dir_all(&folder).unwrap();
    folder
}

fn entry() -> Entry {
    Entry {
        port: 3000,
        pid: 50,
        name: "shop".into(),
        process: "node".into(),
        kind: Kind::Project,
        stop: Stop::Yes,
        web: Some("http"),
        folder: None,
        command: String::new(),
        started_at: Some(1000),
        children: 0,
        open_to_lan: false,
        lan_address: None,
        url_host: "localhost".into(),
        probe_at: ([127, 0, 0, 1], 3000).into(),
    }
}

fn now() -> Now {
    Now { listening: true, started_at: Some(1000), own_pid: 60, children: vec![] }
}

#[test]
fn a_port_is_only_stopped_when_it_is_still_the_same_process() {
    assert_eq!(refusal(&entry(), &now()), None);
    assert_eq!(refusal(&entry(), &Now { started_at: Some(2000), ..now() }), Some(Outcome::Gone));
    assert_eq!(refusal(&entry(), &Now { started_at: None, ..now() }), Some(Outcome::Gone));
    assert_eq!(refusal(&entry(), &Now { listening: false, ..now() }), Some(Outcome::Gone));
    let unknown = Entry { started_at: None, ..entry() };
    assert_eq!(refusal(&unknown, &Now { started_at: None, ..now() }), Some(Outcome::NeedsAdmin));
}

#[test]
fn system_container_and_own_processes_are_never_stopped() {
    for stop in [Stop::System, Stop::Docker, Stop::Wsl, Stop::Ended] {
        assert_eq!(refusal(&Entry { stop, ..entry() }, &now()), Some(Outcome::NotAllowed), "{stop:?}");
    }
    assert_eq!(refusal(&entry(), &Now { own_pid: 50, ..now() }), Some(Outcome::NotAllowed));
    assert_eq!(refusal(&entry(), &Now { children: vec![7, 60], ..now() }), Some(Outcome::NotAllowed));
    assert_eq!(refusal(&Entry { pid: 0, ..entry() }, &now()), Some(Outcome::NeedsAdmin));
}

#[test]
fn a_page_opens_over_the_protocol_it_speaks() {
    assert_eq!(entry().url().as_deref(), Some("http://localhost:3000/"));
    let secure = Entry { web: Some("https"), url_host: "[fe80::1]".into(), ..entry() };
    assert_eq!(secure.url().as_deref(), Some("https://[fe80::1]:3000/"));
    assert_eq!(Entry { web: None, ..entry() }.url(), None);
}

#[test]
fn programs_that_restart_others_are_recognised() {
    assert_eq!(keeper_in("node.exe", r"node C:\npm\node_modules\pm2\lib\Daemon.js"), Some("PM2"));
    assert_eq!(keeper_in("node", "node ./node_modules/.bin/nodemon src/app.js"), Some("nodemon"));
    assert_eq!(keeper_in("com.docker.backend.exe", ""), Some("Docker"));
    assert_eq!(keeper_in("node", "node my-pm22-app/server.js"), None);
}

#[test]
fn a_shell_or_folder_that_only_mentions_a_tool_is_not_a_keeper() {
    assert_eq!(keeper_in("bash.exe", "bash -c \"docker compose up -d && npm run dev\""), None);
    assert_eq!(keeper_in("-zsh", "-zsh -c \"pm2 list; npm run dev\""), None);
    assert_eq!(keeper_in("node", "node /code/docker-demo/server.js"), None);
}

#[test]
fn process_tree_is_walked_in_both_directions() {
    let mut below = descendants(&tree(), 10, |_, _| true);
    below.sort();
    assert_eq!(below, [11, 12, 13]);
    assert_eq!(ancestors(&tree(), 12), [11, 10, 1]);
    let ring: Parents = [(5, 6), (6, 5)].into();
    assert_eq!(descendants(&ring, 5, |_, _| true), [6]);
    assert_eq!(ancestors(&ring, 5), [6]);
}

#[test]
fn a_stranger_is_left_out_with_everything_below_it() {
    assert!(descendants(&tree(), 10, |child, _| child != 11).is_empty());
}

#[test]
fn workers_and_both_ip_versions_share_one_row() {
    let at = |port, pid, address: &str| Listener { port, pid, address: address.parse().unwrap() };
    let rows = group(
        vec![at(3000, 11, "0.0.0.0"), at(3000, 11, "::"), at(3000, 12, "0.0.0.0"), at(3000, 99, "::1"), at(80, 11, "::1")],
        &tree(),
    );
    assert_eq!(rows.iter().map(|r| (r.port, r.pid)).collect::<Vec<_>>(), [(80, 11), (3000, 11), (3000, 99)]);
}

#[test]
fn only_addresses_of_this_machine_are_local() {
    for address in ["127.0.0.1", "127.0.0.53", "::1", "::ffff:127.0.0.1"] {
        assert!(is_loopback(&address.parse().unwrap()), "{address}");
    }
    for address in ["0.0.0.0", "::", "192.168.1.5"] {
        assert!(!is_loopback(&address.parse().unwrap()), "{address}");
    }
}

#[test]
fn programs_are_recognised_by_name() {
    assert_eq!(database_name("postgres.exe"), Some("PostgreSQL"));
    assert_eq!(database_name("sqlservr.exe"), Some("SQL Server"));
    assert_eq!(database_name("node.exe"), None);
    assert_eq!(container_host("com.docker.backend.exe"), Some("docker"));
    assert_eq!(container_host("wslrelay.exe"), Some("wsl"));
    assert_eq!(plain_name("máy chủ.EXE"), "máy chủ");
    assert!(is_system(900, "svchost.exe", None, true));
    assert!(is_system(900, "odd.exe", Some("C:\\Windows\\System32\\odd.exe"), true));
    assert!(!is_system(900, "node.exe", Some("C:\\Program Files\\nodejs\\node.exe"), true));
    assert!(is_system(500, "ControlCenter", Some("/System/Library/ControlCenter"), false));
    assert!(!is_system(0, "", None, false), "an unknown owner is not a system process");
}

#[test]
fn a_project_is_the_nearest_folder_with_a_marker() {
    let home = scratch("home");
    for folder in ["code/shop/src/deep", "code/api/bin/Debug", "notes"] {
        fs::create_dir_all(home.join(folder)).unwrap();
    }
    for file in ["package.json", "code/shop/package.json", "code/api/Api.csproj"] {
        fs::write(home.join(file), "").unwrap();
    }
    let name = |folder: &str| find_project(&home.join(folder), Some(&home)).map(|(name, _)| name);
    assert_eq!(name("code/shop/src/deep").as_deref(), Some("shop"));
    assert_eq!(name("code/api/bin/Debug").as_deref(), Some("api"));
    assert_eq!(name("notes"), None);
    fs::remove_dir_all(home).unwrap();
}

#[test]
fn a_damaged_settings_file_never_breaks_the_app() {
    assert_eq!(parse("not json"), Saved::default());
    assert_eq!(parse("[]"), Saved::default());
    let saved = parse(r#"{"settings":{"theme":"pink","showSystem":true},"window":{"x":1}}"#);
    assert_eq!((saved.settings.theme, saved.settings.show_system, saved.window), (Theme::System, true, None));
}

#[test]
fn settings_and_the_window_place_are_kept() {
    let folder = scratch("settings");
    let mut store = Store::open(folder.clone());
    store.saved.settings.theme = Theme::Dark;
    store.saved.window = Some(Place { x: -5, y: 20, width: 340, height: 360 });
    store.save();
    assert_eq!(Store::open(folder.clone()).saved, store.saved);
    fs::remove_dir_all(folder).unwrap();
}

/// A real process on a real port: found, then stopped, and nothing else is.
#[test]
fn a_real_server_is_found_and_stopped() {
    if std::process::Command::new("node").arg("--version").output().is_err() {
        return;
    }
    let folder = scratch("server");
    fs::write(folder.join("package.json"), "{}").unwrap();
    let start = || {
        let code = "require('net').createServer().listen(0,'127.0.0.1',function(){console.log(this.address().port)})";
        let mut child = std::process::Command::new("node")
            .args(["-e", code])
            .current_dir(&folder)
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let mut line = String::new();
        std::io::BufRead::read_line(&mut std::io::BufReader::new(child.stdout.take().unwrap()), &mut line).unwrap();
        (child, line.trim().parse::<u16>().unwrap())
    };
    let ((mut first, port), (mut other, other_port)) = (start(), start());
    let mut scanner = Scanner::new();
    let found = scanner.scan().into_iter().find(|e| e.port == port).expect("the server is listed");
    assert_eq!((found.pid, found.kind, found.stop), (first.id(), Kind::Project, Stop::Yes));
    let stranger = Entry { started_at: found.started_at.map(|time| time - 1), ..found.clone() };
    assert_eq!(stop_port(&stranger), Outcome::Gone, "one millisecond off is another process");
    // Not collected yet, as with a parent that never does: still counts as stopped.
    assert_eq!(stop_port(&found), Outcome::Stopped);
    first.wait().unwrap();
    assert_eq!(stop_port(&found), Outcome::Gone);
    let after = scanner.scan();
    assert!(after.iter().all(|e| e.port != port));
    assert!(after.iter().any(|e| e.port == other_port), "the other server still runs");
    other.kill().unwrap();
    other.wait().unwrap();
    fs::remove_dir_all(folder).unwrap();
}

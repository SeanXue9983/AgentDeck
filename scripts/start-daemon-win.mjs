#!/usr/bin/env node
// Windows launcher for the AgentDeck daemon, the counterpart of start-daemon.sh.
// scripts/start-daemon.cmd is the entry point (cmd.exe, PowerShell or a double-click)
// and forwards its arguments here: on a typical Windows box "npm start" resolves bash
// to WSL, so the sh launcher does not run.
//
// Besides starting the supervisor in the foreground, this script
//   - keeps the daemon off a port another program owns. A program bound to
//     127.0.0.1:<port> takes over every http://localhost:<port> request while the
//     daemon listens on 0.0.0.0, so the browser and the CLI would talk to that
//     program without any error.
//   - reports progress. The worker is silent while it loads its modules -- a few
//     seconds normally, far longer on a busy disk -- and nothing else on the console
//     says when it is ready.
//   - turns Ctrl+C into a graceful stop that exits 0.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRYPOINT = path.join(REPO_ROOT, "packages", "server", "dist", "scripts", "supervisor-entrypoint.js");
const WEB_UI_DIST_DIR = path.join(REPO_ROOT, "web-ui");
const DEFAULT_LISTEN = "0.0.0.0:6768";
// How many ports above a taken one to try before giving up.
const PORT_FALLBACK_RANGE = 20;
// The worker announces readiness only through the pid lock, and booting is silent, so
// allow for a slow disk before saying so.
const READY_TIMEOUT_MS = 180_000;
const READY_POLL_MS = 200;

/** `host:port`, `[v6]:port` or a bare port. */
export function splitListen(listen) {
  const text = String(listen).trim();
  const match = /^(.*):(\d+)$/.exec(text);
  if (!match) {
    return { host: "", port: Number(text) };
  }
  return { host: match[1].replace(/^\[|\]$/g, ""), port: Number(match[2]) };
}

export function joinListen(host, port) {
  return `${host.includes(":") ? `[${host}]` : host || "0.0.0.0"}:${port}`;
}

//   TCP    127.0.0.1:6768         0.0.0.0:0              LISTENING       22176
export function parseNetstat(text) {
  const sockets = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i.exec(line);
    if (!match) {
      continue;
    }
    const local = match[1];
    sockets.push({ local, port: Number(local.slice(local.lastIndexOf(":") + 1)), pid: Number(match[2]) });
  }
  return sockets;
}

function listeningSockets() {
  return parseNetstat(execFileSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8", windowsHide: true }));
}

/** The lowest port from `from` on that nothing listens, or null within `range`. */
export function firstFreePort(sockets, from, range = PORT_FALLBACK_RANGE) {
  const taken = new Set(sockets.map((socket) => socket.port));
  for (let port = from; port < from + range; port += 1) {
    if (!taken.has(port)) {
      return port;
    }
  }
  return null;
}

// "Orca.exe","22176","Console","1","123,456 K"
export function parseTasklistName(text) {
  return /^"([^"]+)"/.exec(text.trim())?.[1] ?? null;
}

function processName(pid) {
  try {
    return parseTasklistName(
      execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], {
        encoding: "utf8",
        windowsHide: true,
      }),
    );
  } catch {
    return null;
  }
}

function describeOwners(sockets) {
  const names = new Map();
  for (const { pid } of sockets) {
    if (pid > 0 && !names.has(pid)) {
      names.set(pid, processName(pid));
    }
  }
  return [...names].map(([pid, name]) => `${name ?? "unknown process"} (PID ${pid})`).join(", ");
}

/** The daemon serving this home according to its pid lock, or null when none is alive. */
function runningDaemon(home) {
  let lock;
  try {
    lock = JSON.parse(fs.readFileSync(path.join(home, "paseo.pid"), "utf8"));
  } catch {
    return null;
  }
  if (typeof lock?.pid !== "number" || !lock.listen) {
    return null;
  }
  try {
    process.kill(lock.pid, 0);
  } catch (error) {
    if (error?.code !== "EPERM") {
      return null;
    }
  }
  return lock;
}

// Same as start-daemon.sh: persist the listen address and open CORS so remote clients
// (LAN devices) can connect. Every other key is left as it is.
function persistListen(configPath, listen) {
  let config = {};
  if (fs.existsSync(configPath)) {
    try {
      config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    } catch {
      // Overwriting it would take the user's settings with it.
      throw new Error(`cannot parse ${configPath}: fix or remove it, then start again`);
    }
  }
  config.version ??= 1;
  config.daemon ??= {};
  config.daemon.listen = listen;
  config.daemon.cors ??= {};
  config.daemon.cors.allowedOrigins = ["*"];
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
}

/** Where to open the UI: localhost plus, on a wildcard bind, the LAN address. */
export function uiUrls(listen, networkInterfaces = os.networkInterfaces()) {
  const { host, port } = splitListen(listen);
  const isPrivate = (address) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);
  // Prefer a physical adapter over virtual ones (VMware, Hyper-V, WSL, ...).
  const isVirtual = (name) => /vmware|virtual|vethernet|hyper-v|wsl|docker|loopback|bluetooth|tap-|vbox/i.test(name);
  if (host !== "0.0.0.0" && host !== "::" && host !== "") {
    return [`http://${host.includes(":") ? `[${host}]` : host}:${port}/`];
  }
  const lan = [];
  for (const [name, list] of Object.entries(networkInterfaces)) {
    for (const { family, address, internal } of list ?? []) {
      if (family === "IPv4" && !internal) {
        lan.push({ name, address });
      }
    }
  }
  const adapter = lan.find((a) => isPrivate(a.address) && !isVirtual(a.name)) ?? lan.find((a) => isPrivate(a.address));
  const urls = [`http://localhost:${port}/`];
  if (adapter) {
    urls.push(`http://${adapter.address}:${port}/`);
  }
  return urls;
}

function printHelp(home) {
  console.log(`Usage: start-daemon.cmd [daemon args]`);
  console.log();
  console.log("Starts the AgentDeck daemon in the foreground with the browser UI enabled.");
  console.log("Extra args are passed to the daemon, e.g. --no-web-ui.");
  console.log();
  console.log("  PASEO_LISTEN    listen address (default 0.0.0.0:6768, LAN accessible;");
  console.log("                  set 127.0.0.1:6768 to reach it from this PC only). When");
  console.log("                  another program has the port, the next free one is used.");
  console.log(`  PASEO_HOME      daemon home dir   (default ${home})`);
  console.log("  PASEO_PASSWORD  set to protect the daemon with a password");
  console.log();
  console.log("Windows may ask once to let node.js through the firewall; that is what");
  console.log("makes the UI reachable from other devices on the network.");
  console.log("After Ctrl+C, cmd asks whether to terminate the batch job; answer Y.");
}

function printBanner(home, listen, webUi) {
  const urls = webUi ? uiUrls(listen) : [];
  const line = "======================================================";
  console.log(line);
  console.log("  AgentDeck Daemon");
  console.log(line);
  console.log(`  Home:   ${home}`);
  console.log(`  Listen: ${listen}`);
  if (webUi) {
    urls.forEach((url, index) => {
      const suffix = index > 0 ? "  (LAN)" : "";
      console.log(`${index === 0 ? "  UI:     " : "          "}${url}${suffix}`);
    });
  } else {
    console.log("  UI:     disabled (--no-web-ui)");
  }
  console.log(line);
  console.log("  Press Ctrl+C to stop.");
}

/** Resolves true once the daemon serving `home` reports its listen address. */
function waitForReady(pidLockPath, launchedAt) {
  let timer;
  const promise = new Promise((resolve) => {
    timer = setInterval(() => {
      let lock = null;
      try {
        lock = JSON.parse(fs.readFileSync(pidLockPath, "utf8"));
      } catch {
        // Not written yet, or mid-write.
      }
      // A stale lock from an earlier run carries a listen address too.
      if (lock?.listen && Date.parse(lock.startedAt) >= launchedAt - 2000) {
        resolve(true);
      } else if (Date.now() - launchedAt > READY_TIMEOUT_MS) {
        resolve(false);
      }
    }, READY_POLL_MS);
  });
  return { promise, stop: () => clearInterval(timer) };
}

async function main(argv) {
  if (argv.includes("--help") || argv.includes("-h") || argv.includes("/?")) {
    printHelp(process.env.PASEO_HOME || path.join(os.homedir(), ".agentdeck"));
    return 0;
  }
  if (!fs.existsSync(ENTRYPOINT)) {
    console.error(`  error: server build not found: ${ENTRYPOINT}`);
    console.error("  Run: npm ci && npm run build:server");
    return 1;
  }

  const home = process.env.PASEO_HOME || path.join(os.homedir(), ".agentdeck");
  process.env.PASEO_HOME = home;
  fs.mkdirSync(home, { recursive: true });
  if (fs.existsSync(WEB_UI_DIST_DIR)) {
    // Serve the prebuilt browser UI from the repo's web-ui artifact directory.
    process.env.PASEO_WEB_UI_DIST_DIR ??= WEB_UI_DIST_DIR;
  }

  const running = runningDaemon(home);
  if (running) {
    console.error(`  error: an AgentDeck daemon already serves ${home} (PID ${running.pid}, ${running.listen}).`);
    for (const url of uiUrls(running.listen)) {
      console.error(`  It is running at ${url}`);
    }
    console.error(`  Stop it first: node packages\\cli\\bin\\paseo daemon stop --home "${home}"`);
    return 1;
  }

  const requested = process.env.PASEO_LISTEN;
  let listen = requested || DEFAULT_LISTEN;
  const { host, port } = splitListen(listen);
  const sockets = listeningSockets();
  const taken = sockets.filter((socket) => socket.port === port);
  if (taken.length > 0) {
    const alternative = firstFreePort(sockets, port + 1);
    if (requested || alternative === null) {
      console.error(`  error: cannot listen on ${listen}: the port is already in use by ${describeOwners(taken)}.`);
      const suggestion = alternative ?? port + 1;
      console.error(`  Set PASEO_LISTEN to another address, e.g. ${joinListen(host, suggestion)}.`);
      return 1;
    }
    console.log(`  NOTE: port ${port} is already in use by ${describeOwners(taken)};`);
    console.log(`        using port ${alternative} instead. Set PASEO_LISTEN to choose another.`);
    console.log();
    listen = joinListen(host, alternative);
  }
  process.env.PASEO_LISTEN = listen;
  try {
    persistListen(path.join(home, "config.json"), listen);
  } catch (error) {
    console.error(`  error: ${error.message}`);
    return 1;
  }

  const webUi = !argv.includes("--no-web-ui");
  printBanner(home, listen, webUi);
  console.log();
  console.log("  Starting the daemon worker ...");
  console.log("  (silent for a few seconds while it loads; longer when the disk is busy)");
  console.log();

  const launchedAt = Date.now();
  const child = spawn(process.execPath, [ENTRYPOINT, "--web-ui", ...argv], { stdio: "inherit" });
  const ready = waitForReady(path.join(home, "paseo.pid"), launchedAt);
  let interrupts = 0;
  process.on("SIGINT", () => {
    interrupts += 1;
    if (interrupts === 1) {
      // The supervisor shares the console, so it got the Ctrl+C too and stops the worker.
      console.log("\n  Stopping ...");
      return;
    }
    // The graceful stop did not finish: take the whole tree down.
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  });
  void ready.promise.then((isReady) => {
    // Already gone: the exit message below covers it.
    if (child.exitCode !== null) {
      return;
    }
    console.log();
    if (isReady) {
      const seconds = ((Date.now() - launchedAt) / 1000).toFixed(1);
      console.log(`  Ready (${seconds} s).${webUi ? ` Open ${uiUrls(listen)[0]} in a browser.` : ""}`);
    } else {
      console.log(`  Still starting after ${READY_TIMEOUT_MS / 1000} s. Check ${path.join(home, "daemon.log")}.`);
    }
  });
  const exitCode = await new Promise((resolve) => {
    child.on("error", (error) => {
      console.error(`  error: could not start the daemon: ${error.message}`);
      resolve(1);
    });
    child.on("exit", (code) => resolve(code ?? 1));
  });
  ready.stop();
  if (exitCode !== 0 && interrupts === 0) {
    console.log(`\n  Daemon exited with code ${exitCode}. See ${path.join(home, "daemon.log")}.`);
  }
  return exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  process.exitCode = await main(process.argv.slice(2));
}

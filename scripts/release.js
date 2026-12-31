// Finishes a release after build-win: adds the README, license and example projects beside the exe, then zips the folder as
// dist/Derelict-Empires-Hull-Blockout-<version>-win64.zip.
//   npm run release                                  makes the zip
//   npm run release -- --publish [--notes file.md]   ...and publishes it as the GitHub release v<version>
// The Tool Manager installs and updates from those releases. Bump "version" in package.json, commit and push first:
// the release is tagged at the current commit. Signs in like git push does, or with GH_TOKEN.
"use strict";
const fs = require("fs"), path = require("path"), {execFileSync} = require("child_process");
const {version} = require("../package.json");
const root = path.join(__dirname, ".."), dist = path.join(root, "dist"), folder = "Derelict Empires Hull Blockout-win32-x64";
const args = process.argv.slice(2), publishing = args.includes("--publish");
const notesFile = args.includes("--notes") ? args[args.indexOf("--notes") + 1] : null;
const git = (...a) => execFileSync("git", a, {cwd: root, encoding: "utf8"}).trim();

function makeZip() {
  for (const f of ["README.md", "LICENSE.txt"]) fs.copyFileSync(path.join(root, f), path.join(dist, folder, f));
  fs.mkdirSync(path.join(dist, folder, "examples"), {recursive: true});
  for (const f of fs.readdirSync(path.join(root, "examples")).filter(f => f.endsWith(".dehull"))) fs.copyFileSync(path.join(root, "examples", f), path.join(dist, folder, "examples", f));
  const zip = `Derelict-Empires-Hull-Blockout-${version}-win64.zip`;
  fs.rmSync(path.join(dist, zip), {force: true});
  // Windows' own tar writes zips; name it in full so Git Bash's GNU tar (which can't) isn't picked up instead.
  const tar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
  execFileSync(tar, ["-a", "-c", "-f", zip, folder], {cwd: dist, stdio: "inherit"});
  return path.join(dist, zip);
}

function token() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  const out = execFileSync("git", ["credential", "fill"], {cwd: root, input: "protocol=https\nhost=github.com\n\n", encoding: "utf8",
    env: {...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never"}});
  const m = /^password=(.+)$/m.exec(out);
  if (!m) throw new Error("not signed in to GitHub: run git push once, or set GH_TOKEN");
  return m[1].trim();
}

async function publish(zip) {
  if (git("status", "--porcelain")) throw new Error("uncommitted changes: commit and push them first");
  const head = git("rev-parse", "HEAD");
  if (!git("branch", "-r", "--contains", head)) throw new Error("this commit isn't pushed to GitHub: push it first");
  const repo = /github\.com[/:](.+?)(?:\.git)?$/.exec(git("remote", "get-url", "origin"))[1];
  const auth = "Bearer " + token(), tag = "v" + version;
  const call = async (method, url, body, type = "application/json") => {
    const r = await fetch(url.startsWith("https:") ? url : `https://api.github.com/repos/${repo}${url}`, {method, body,
      headers: {Authorization: auth, Accept: "application/vnd.github+json", "User-Agent": "release-script", ...(body ? {"Content-Type": type} : {})}});
    const text = await r.text();
    if (!r.ok) throw new Error(`GitHub ${method} ${url}: ${r.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };
  // A draft until the file is up, so the Tool Manager never sees half a release. Run again, it replaces the file.
  const notes = notesFile ? {body: fs.readFileSync(notesFile, "utf8")} : {};
  let rel = (await call("GET", "/releases?per_page=100")).find(r => r.tag_name === tag);
  if (!rel) rel = await call("POST", "/releases", JSON.stringify({tag_name: tag, target_commitish: head, name: "Hull Blockout " + version, draft: true, ...notes}));
  const name = path.basename(zip), old = rel.assets.find(a => a.name === name);
  if (old) await call("DELETE", "/releases/assets/" + old.id);
  console.log("Uploading " + name + "...");
  await call("POST", `https://uploads.github.com/repos/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, fs.readFileSync(zip), "application/zip");
  rel = await call("PATCH", "/releases/" + rel.id, JSON.stringify({draft: false, ...notes}));
  console.log("Published: " + rel.html_url);
}

(async () => {
  const zip = makeZip();
  console.log("Release: " + zip);
  if (publishing) await publish(zip);
})().catch(err => { console.error("RELEASE FAILED: " + err.message); process.exit(1); });

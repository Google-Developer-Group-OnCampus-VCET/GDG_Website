import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BINARY_EXT = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".svg",
  ".pdf",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".db",
  ".sqlite",
]);

const FORBIDDEN_PATHS = [
  /(^|\/)export-data\//i,
  /(^|\/)\.env(?:\.[^/]+)?$/i,
  /(^|\/)data\/.*\.db/i,
  /(^|\/)firebase-data-export\.json$/i,
  /(^|\/)registrations-export\.csv$/i,
  /\.(pem|key|p12|pfx)$/i,
];

const SECRET_RULES = [
  {
    name: "GitHub Classic PAT",
    regex: new RegExp("\\bghp" + "_[A-Za-z0-9]{20,}\\b"),
  },
  {
    name: "GitHub Fine-Grained PAT",
    regex: new RegExp("\\bgithub_" + "pat_[A-Za-z0-9_]{20,}\\b"),
  },
  {
    name: "Google API Key",
    regex: new RegExp("\\bAIza" + "[0-9A-Za-z\\-_]{30,}\\b"),
  },
  {
    name: "AWS Access Key ID",
    regex: new RegExp("\\b(?!AKIAIOSFODNN7EXAMPLE\\b)AKIA" + "[0-9A-Z]{16}\\b"),
  },
  {
    name: "Resend API Key",
    regex: new RegExp("\\bre_" + "[A-Za-z0-9_]{20,}\\b"),
  },
  {
    name: "Private Key Block",
    regex: new RegExp("-----BEGIN [A-Z0-9 ]*PRIVATE " + "KEY-----"),
  },
];

const HARDCODED_FALLBACK_REGEX =
  /\bDEFAULT_DEV_[A-Z0-9_]*(SECRET|PASSCODE|PASSWORD|ACCESS_CODE|ADMIN_EMAIL)\b/;

function listCandidateFiles() {
  const out = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }
  );
  return out.split("\0").filter(Boolean);
}

function checkGitRemotes(failures) {
  try {
    const remotes = execFileSync("git", ["remote", "-v"], { encoding: "utf8" });
    for (const line of remotes.split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (/https?:\/\/[^/\s@]+@/i.test(line)) {
        const remoteName = line.split(/\s+/)[0] || "unknown";
        failures.push(
          `Git remote "${remoteName}" contains embedded credentials/PAT in .git/config URL.`
        );
        break;
      }
    }
  } catch {
    // Ignore if git remote inspection is unavailable
  }
}

function main() {
  const failures = [];
  checkGitRemotes(failures);

  const files = listCandidateFiles();
  for (const relPath of files) {
    const normalized = relPath.replace(/\\/g, "/");
    if (
      normalized.startsWith("node_modules/") ||
      normalized.startsWith(".next/") ||
      normalized === "package-lock.json"
    ) {
      continue;
    }

    const isEnvExample = /(^|\/)\.env\.example$/i.test(normalized);
    if (!isEnvExample) {
      for (const pattern of FORBIDDEN_PATHS) {
        if (pattern.test(normalized)) {
          failures.push(`Forbidden sensitive/export file tracked or unstaged: ${normalized}`);
          break;
        }
      }
    }

    const ext = path.extname(normalized).toLowerCase();
    if (BINARY_EXT.has(ext)) continue;

    let content;
    try {
      const stat = fs.statSync(normalized);
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;
      content = fs.readFileSync(normalized, "utf8");
    } catch {
      continue;
    }

    for (const rule of SECRET_RULES) {
      if (rule.regex.test(content)) {
        failures.push(`Potential ${rule.name} detected in ${normalized}`);
      }
    }

    if (
      normalized.startsWith("src/") &&
      !normalized.endsWith(".test.ts") &&
      HARDCODED_FALLBACK_REGEX.test(content)
    ) {
      failures.push(`Hardcoded dev fallback secret/credential identifier in ${normalized}`);
    }
  }

  if (failures.length > 0) {
    console.error("SECURITY CHECK FAILED:");
    for (const msg of failures) {
      console.error(`  - ${msg}`);
    }
    process.exit(1);
  }

  console.log(`Secret & export guard passed across ${files.length} files.`);
}

main();

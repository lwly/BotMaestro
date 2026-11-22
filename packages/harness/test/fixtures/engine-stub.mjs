#!/usr/bin/env node
/**
 * Deterministic CLI stub for M2 gate: answers --version and dumps a JSONL fixture
 * from BOTMAESTRO_ENGINE_STUB_FIXTURE (Cursor / CodeBuddy stream-json shapes).
 */
import { readFileSync } from "node:fs";

if (process.argv.includes("--version")) {
  process.stdout.write("engine-stub 0.0.1\n");
  process.exit(0);
}

const fixture = process.env.BOTMAESTRO_ENGINE_STUB_FIXTURE;
if (!fixture) {
  process.stderr.write("BOTMAESTRO_ENGINE_STUB_FIXTURE is required\n");
  process.exit(1);
}

process.stdout.write(readFileSync(fixture, "utf8"));
if (!fixture.endsWith("\n")) process.stdout.write("\n");
process.exit(0);

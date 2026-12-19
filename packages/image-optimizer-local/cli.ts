#!/usr/bin/env node
import { runCli } from "./src/cli.ts";

const exitCode = await runCli({ argv: process.argv.slice(2) });
process.exit(exitCode);

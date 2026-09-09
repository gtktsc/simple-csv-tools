#!/usr/bin/env node
import { csvgrepStream } from '@cli/commands/csvgrep';
import { runCli } from '@cli/run';

await runCli(csvgrepStream);

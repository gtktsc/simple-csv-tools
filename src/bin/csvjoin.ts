#!/usr/bin/env node
import { csvjoin } from '@cli/commands/csvjoin';
import { runCli } from '@cli/run';

await runCli(csvjoin);

#!/usr/bin/env node
import { csvstat } from '@cli/commands/csvstat';
import { runCli } from '@cli/run';

await runCli(csvstat);

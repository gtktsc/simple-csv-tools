#!/usr/bin/env node
import { csvlook } from '@cli/commands/csvlook';
import { runCli } from '@cli/run';

await runCli(csvlook);

#!/usr/bin/env node
import { csvformatStream } from '@cli/commands/csvformat';
import { runCli } from '@cli/run';

await runCli(csvformatStream);

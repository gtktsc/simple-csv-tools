#!/usr/bin/env node
import { csvstackStream } from '@cli/commands/csvstack';
import { runCli } from '@cli/run';

await runCli(csvstackStream);

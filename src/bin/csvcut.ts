#!/usr/bin/env node
import { csvcutStream } from '@cli/commands/csvcut';
import { runCli } from '@cli/run';

await runCli(csvcutStream);

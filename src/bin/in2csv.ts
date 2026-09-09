#!/usr/bin/env node
import { in2csvStream } from '@cli/commands/in2csv';
import { runCli } from '@cli/run';

await runCli(in2csvStream);

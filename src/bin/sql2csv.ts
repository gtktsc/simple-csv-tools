#!/usr/bin/env node
import { sql2csvStream } from '@cli/commands/sql2csv';
import { runCli } from '@cli/run';

await runCli(sql2csvStream);

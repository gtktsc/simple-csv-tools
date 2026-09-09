#!/usr/bin/env node
import { csvjsonStream } from '@cli/commands/csvjson';
import { runCli } from '@cli/run';

await runCli(csvjsonStream);

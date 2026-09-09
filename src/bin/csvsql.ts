#!/usr/bin/env node
import { csvsqlStream } from '@cli/commands/csvsql';
import { runCli } from '@cli/run';

await runCli(csvsqlStream);

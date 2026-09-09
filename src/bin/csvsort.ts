#!/usr/bin/env node
import { csvsort } from '@cli/commands/csvsort';
import { runCli } from '@cli/run';

await runCli(csvsort);

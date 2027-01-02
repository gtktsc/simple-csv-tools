#!/usr/bin/env node
import { csvdiff } from '@cli/commands/csvdiff';
import { runCli } from '@cli/run';

await runCli(csvdiff);

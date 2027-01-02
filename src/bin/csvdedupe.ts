#!/usr/bin/env node
import { csvdedupeStream } from '@cli/commands/csvdedupe';
import { runCli } from '@cli/run';

await runCli(csvdedupeStream);

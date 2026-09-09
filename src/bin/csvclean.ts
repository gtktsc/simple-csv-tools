#!/usr/bin/env node
import { csvcleanStream } from '@cli/commands/csvclean';
import { runCli } from '@cli/run';

await runCli(csvcleanStream);

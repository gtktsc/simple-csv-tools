import { CliError } from '@cli/errors';
import { usageTextForCommand } from '@cli/help';
import type { CliCommand } from '@csv-types/examples';

/**
 * Builds the error for arguments that a command cannot accept.
 *
 * @param {CliCommand} command - Public executable name.
 * @param {string} message - What is wrong with the arguments.
 * @returns {CliError} Error with the command usage and exit status 2.
 */
export const usageError = (command: CliCommand, message: string): CliError =>
  new CliError(`${usageTextForCommand(command)}\n${command}: error: ${message}`, 2);

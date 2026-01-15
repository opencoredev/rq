#!/usr/bin/env bun
import { rq, type RqOptions } from "./rq";

const VERSION = "1.0.0";

const HELP = `Usage: rq [OPTION]... [FILE]...
Remove (unlink) the FILE(s).

  -f, --force           ignore nonexistent files and arguments, never prompt
  -i                    prompt before every removal
  -I                    prompt once before removing more than three files, or
                          when removing recursively
  -r, -R, --recursive   remove directories and their contents recursively
  -d, --dir             remove empty directories
  -v, --verbose         explain what is being done
  -x, --one-file-system when removing a hierarchy, skip directories on a
                          different file system
      --no-preserve-root  do not treat '/' specially
      --preserve-root   do not remove '/' (default)
      --help            display this help and exit
      --version         output version information and exit

By default, rq does not remove directories. Use the --recursive (-r or -R)
option to remove each listed directory, too, along with all of its contents.

rq is a fast alternative to rm, powered by Bun.
`;

function parseArguments(): { paths: string[]; options: RqOptions } {
  const args = process.argv.slice(2);
  
  if (args.length === 0) {
    console.error("rq: missing operand");
    console.error("Try 'rq --help' for more information.");
    process.exit(1);
  }
  
  const options: RqOptions = {
    preserveRoot: true,
  };
  const paths: string[] = [];
  let endOfOptions = false;
  
  for (const arg of args) {
    if (endOfOptions || !arg.startsWith("-") || arg === "-") {
      paths.push(arg);
      continue;
    }
    
    if (arg === "--") {
      endOfOptions = true;
      continue;
    }
    
    if (arg.startsWith("--")) {
      switch (arg) {
        case "--help":
          console.log(HELP);
          process.exit(0);
        case "--version":
          console.log(`rq ${VERSION}`);
          process.exit(0);
        case "--force":
          options.force = true;
          break;
        case "--recursive":
          options.recursive = true;
          break;
        case "--dir":
          options.directory = true;
          break;
        case "--verbose":
          options.verbose = true;
          break;
        case "--one-file-system":
          options.oneFileSystem = true;
          break;
        case "--preserve-root":
          options.preserveRoot = true;
          options.noPreserveRoot = false;
          break;
        case "--no-preserve-root":
          options.noPreserveRoot = true;
          options.preserveRoot = false;
          break;
        default:
          console.error(`rq: unrecognized option '${arg}'`);
          console.error("Try 'rq --help' for more information.");
          process.exit(1);
      }
    } else {
      const flags = arg.slice(1);
      for (const flag of flags) {
        switch (flag) {
          case "f":
            options.force = true;
            break;
          case "i":
            options.interactive = true;
            break;
          case "I":
            options.interactiveOnce = true;
            break;
          case "r":
          case "R":
            options.recursive = true;
            break;
          case "d":
            options.directory = true;
            break;
          case "v":
            options.verbose = true;
            break;
          case "x":
            options.oneFileSystem = true;
            break;
          default:
            console.error(`rq: invalid option -- '${flag}'`);
            console.error("Try 'rq --help' for more information.");
            process.exit(1);
        }
      }
    }
  }
  
  if (paths.length === 0) {
    console.error("rq: missing operand");
    console.error("Try 'rq --help' for more information.");
    process.exit(1);
  }
  
  if (options.interactiveOnce && paths.length > 3) {
    options.interactive = true;
  }
  
  return { paths, options };
}

async function main() {
  const { paths, options } = parseArguments();
  
  const result = await rq(paths, options);
  
  for (const error of result.errors) {
    console.error(error);
  }
  
  if (result.errors.length > 0) {
    process.exit(1);
  }
}

main();

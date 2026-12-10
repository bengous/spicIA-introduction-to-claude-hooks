import { statSync } from "node:fs";
import { resolve } from "node:path";

type HookInput =
  | { hook_event_name: "UserPromptSubmit"; prompt: string }
  | { hook_event_name: "PreToolUse"; tool_name: "Read"; tool_input: { file_path: string } }
  | { hook_event_name: "PreToolUse"; tool_name: "Bash"; cwd: string; tool_input: { command: string } };

const IBAN_SUISSE = /\bCH\d{2}(?: ?[0-9A-Z]){17}\b/i;
const SEPARATEURS_SHELL = /[\s<>|;&()"'`=]+/;

function bloque(message: string): never {
  console.error(message);
  process.exit(2);
}

async function fichierContientIban(chemin: string): Promise<boolean> {
  return statSync(chemin, { throwIfNoEntry: false })?.isFile() === true && IBAN_SUISSE.test(await Bun.file(chemin).text());
}

const input = (await Bun.stdin.json()) as HookInput;

if (input.hook_event_name === "UserPromptSubmit" && IBAN_SUISSE.test(input.prompt)) {
  bloque("Message bloqué : il contient un IBAN suisse. Retirez-le et renvoyez.");
}

if (input.hook_event_name === "PreToolUse" && input.tool_name === "Read") {
  if (await fichierContientIban(input.tool_input.file_path)) {
    bloque(`Lecture bloquée : ${input.tool_input.file_path} contient un IBAN suisse.`);
  }
}

if (input.hook_event_name === "PreToolUse" && input.tool_name === "Bash") {
  const { command } = input.tool_input;
  if (IBAN_SUISSE.test(command)) {
    bloque("Commande bloquée : elle contient un IBAN suisse.");
  }
  for (const mot of command.split(SEPARATEURS_SHELL).filter(Boolean)) {
    const chemin = resolve(input.cwd, mot.replace(/^\/([a-z])\//i, "$1:/"));
    if (await fichierContientIban(chemin)) {
      bloque(`Commande bloquée : elle touche ${chemin}, qui contient un IBAN suisse.`);
    }
  }
}

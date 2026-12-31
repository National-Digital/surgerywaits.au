// The addresses this site has published, and where each one that is no longer built now leads.

export interface Redirect {
  from: string;
  to: string;
}

export interface Reconciled {
  addresses: string[];
  redirects: Redirect[];
  problems: string[];
}

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// The list holds each address under the folder above it, so it stays small: the folder on its own
// line, then one indented name for each address in it. The home page is a dot under "/".
export function formatAddresses(addresses: readonly string[]): string {
  const folders = new Map<string, string[]>();
  for (const address of addresses) {
    const cut = address.lastIndexOf('/', address.length - 2) + 1;
    const folder = address === '/' ? '/' : address.slice(0, cut);
    const name = address === '/' ? '.' : address.slice(cut);
    folders.set(folder, [...(folders.get(folder) ?? []), name]);
  }
  return [...folders]
    .sort(([a], [b]) => byCode(a, b))
    .flatMap(([folder, names]) => [folder, ...names.sort(byCode).map((name) => `  ${name}`)])
    .map((line) => `${line}\n`)
    .join('');
}

export function parseAddresses(text: string): string[] {
  let folder: string | undefined;
  return text.split('\n').flatMap((line) => {
    if (line.startsWith('  ')) {
      if (folder === undefined) {
        throw new RangeError(`the address list names ${line.trim()} before any folder`);
      }
      return [line === '  .' ? folder : `${folder}${line.slice(2)}`];
    }
    folder = line === '' ? folder : line;
    return [];
  });
}

// The closest page above an address that is built. The home page stands in for nothing.
export function survivor(address: string, built: ReadonlySet<string>): string | undefined {
  const parts = address.split('/').filter((part) => part !== '');
  for (let length = parts.length - 1; length > 0; length -= 1) {
    const parent = `/${parts.slice(0, length).join('/')}/`;
    if (built.has(parent)) {
      return parent;
    }
  }
  return undefined;
}

export function reconcile(
  built: ReadonlySet<string>,
  published: readonly string[],
  table: readonly Redirect[],
): Reconciled {
  const problems: string[] = [];
  const addresses = [...new Set([...published, ...built])].sort(byCode);
  const targets = new Map<string, string>();
  for (const { from, to } of table) {
    // An address that is built again answers for itself.
    if (built.has(from)) {
      continue;
    }
    const page = to.split('#')[0] ?? to;
    if (built.has(page)) {
      targets.set(from, to);
      continue;
    }
    const parent = survivor(page, built);
    if (parent === undefined) {
      problems.push(`${from} redirects to ${page}, which is not built: set its target by hand`);
    }
    targets.set(from, parent ?? to);
  }
  for (const address of addresses) {
    if (built.has(address) || targets.has(address)) {
      continue;
    }
    // A data file has no page above it, so its redirect is written by hand.
    const parent = address.endsWith('/') ? survivor(address, built) : undefined;
    if (parent === undefined) {
      problems.push(`${address} was published and is not built: add its redirect by hand`);
    } else {
      targets.set(address, parent);
    }
  }
  const redirects = [...targets]
    .map(([from, to]) => ({ from, to }))
    .sort((a, b) => byCode(a.from, b.from));
  return { addresses, redirects, problems };
}

/** Every link to our own site in emails, chats and notifications. No emulator needed. */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { SITE_URL, siteLink } from '../../functions/src/siteLinks';
import { renderTemplate } from '../../functions/src/emailHelpers';
import router from '../router';

const read = (dir: string, extension: string) => readdirSync(dir)
  .filter(name => name.endsWith(extension))
  .map(name => ({ name, text: readFileSync(`${dir}/${name}`, 'utf8') }));

const code = read('functions/src', '.ts');
const templates = read('functions/templates', '.html');
const pageFor = (path: string) => router.resolve(path).name;

describe('links to our own site', () => {
  it('builds a full address', () => {
    expect(siteLink('/directory/pond-place')).toBe('https://ctchickens.com/directory/pond-place');
  });

  it('never writes out an old "#" address', () => {
    for (const { name, text } of [...code, ...templates]) expect(text, name).not.toContain('ctchickens.com/#');
  });

  it('uses pages that exist in code', () => {
    const paths = code.flatMap(({ text }) => [...text.matchAll(/siteLink\(([`'])(\/.*?)\1\)/g)].map(m => m[2]!.replace(/\$\{.*?\}/g, 'x')));
    expect(paths).toContain('/inbox/x');
    for (const path of paths) expect(pageFor(path), path).not.toBe('not-found');
  });

  it('uses pages that exist in email templates', () => {
    for (const { name } of templates.filter(t => !t.name.startsWith('_'))) {
      const html = renderTemplate(name, { subject: 'Hi', slug: 'pond-place' });
      const paths = [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]!).filter(url => url.startsWith(`${SITE_URL}/`)).map(url => url.slice(SITE_URL.length));
      expect(paths, name).toEqual(expect.arrayContaining(['/inbox', '/legal']));
      for (const path of paths) expect(pageFor(path), `${name}: ${path}`).not.toBe('not-found');
    }
  });
});

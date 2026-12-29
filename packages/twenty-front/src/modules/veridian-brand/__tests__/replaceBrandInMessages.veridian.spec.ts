import { readFileSync } from 'fs';
import { join } from 'path';

import { replaceBrandInMessages } from '@/veridian-brand/replaceBrandInMessages';

describe('replaceBrandInMessages', () => {
  it('replaces the upstream brand', () => {
    expect(replaceBrandInMessages({ a: ['Bienvenue sur Twenty'] })).toEqual({ a: ['Bienvenue sur Veridian CRM'] });
  });

  it('no longer claims that team@ and support@ senders are excluded, in the real French catalog', () => {
    const catalog = readFileSync(join(__dirname, '../../../locales/fr-FR.po'), 'utf8');
    const message = /msgid "Don't import emails from team@[^"]*"\nmsgstr "([^"]+)"/.exec(catalog)?.[1];

    expect(message).toContain('team@');
    expect(replaceBrandInMessages({ message }).message).toBe("N'importez pas les e-mails de noreply@ notifications@ news@...");
  });
});

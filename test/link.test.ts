import { beforeEach, describe, expect, it } from 'bun:test';
import { NotFoundError } from 'elysia';
import { LinkService } from '@/service';
import { BASE_URL } from '../src/const';
import { InMemoryLinkStore } from './helpers';

describe('LinkService (unit)', () => {
  let store: InMemoryLinkStore;
  let service: LinkService;

  beforeEach(() => {
    store = new InMemoryLinkStore();
    service = new LinkService(store);
  });

  describe('create', () => {
    it('auto-generates a 6-character slug when omitted', async () => {
      const res = await service.create({ source: 'https://example.com/docs' });

      expect(res.errors).toBe(false);
      expect(res.message).toBe('Link created');
      expect(res.data).toBeDefined();
      expect(res.data?.source).toBe('https://example.com/docs');
      expect(res.data?.slug).toHaveLength(6);
      expect(res.data?.result).toBe(`${BASE_URL}/${res.data?.slug}`);
      expect(store.links.size).toBe(1);
    });

    it('preserves a custom slug when unique', async () => {
      const res = await service.create({
        source: 'https://example.com/custom',
        slug: 'my-slug',
      });

      expect(res.errors).toBe(false);
      expect(res.data?.slug).toBe('my-slug');
      expect(res.data?.result).toBe(`${BASE_URL}/my-slug`);
    });

    it('appends a 3-character suffix when a custom slug collides', async () => {
      await service.create({
        source: 'https://example.com/first',
        slug: 'taken',
      });

      const second = await service.create({
        source: 'https://example.com/second',
        slug: 'taken',
      });

      expect(second.errors).toBe(false);
      expect(second.data?.slug.startsWith('taken')).toBe(true);
      expect(second.data?.slug).toHaveLength('taken'.length + 3);
      expect(second.data?.slug).not.toBe('taken');
      expect(second.data?.result).toBe(`${BASE_URL}/${second.data?.slug}`);
      expect(store.links.size).toBe(2);
    });
  });

  describe('getURL', () => {
    it('returns source URL when slug exists', async () => {
      await service.create({
        source: 'https://example.com/target',
        slug: 'go-target',
      });

      const url = await service.getURL('go-target');
      expect(url).toBe('https://example.com/target');
    });

    it('returns null when slug does not exist', async () => {
      const url = await service.getURL('missing-slug');
      expect(url).toBeNull();
    });
  });

  describe('list', () => {
    beforeEach(async () => {
      for (let i = 1; i <= 7; i += 1) {
        await service.create({
          source: `https://example.com/article-${i}`,
          slug: `art-${i}`,
        });
      }
      await service.create({
        source: 'https://bun.sh/docs/runtime',
        slug: 'bun-docs',
      });
    });

    it('uses default pagination (page=1, take=5) with accurate totals', async () => {
      const res = await service.list();

      expect(res.message).toBe('Links found');
      expect(res.data).toHaveLength(5);
      expect(res.page).toEqual({
        size: 5,
        current: 1,
        total: 8,
        totalPage: 2,
      });
      expect(res.data?.[0]?.result).toBe(`${BASE_URL}/art-1`);
    });

    it('supports custom page and perpage pagination', async () => {
      const res = await service.list(2, 3);

      expect(res.data).toHaveLength(3);
      expect(res.data?.map((item) => item.source)).toEqual([
        'https://example.com/article-4',
        'https://example.com/article-5',
        'https://example.com/article-6',
      ]);
      expect(res.page).toEqual({
        size: 3,
        current: 2,
        total: 8,
        totalPage: 3,
      });
    });

    it('filters by search matching source or slug', async () => {
      const bySource = await service.list(1, 5, 'bun.sh');
      expect(bySource.data).toHaveLength(1);
      expect(bySource.data?.[0]?.source).toBe('https://bun.sh/docs/runtime');
      expect(bySource.page).toEqual({
        size: 5,
        current: 1,
        total: 1,
        totalPage: 1,
      });

      const bySlug = await service.list(1, 5, 'art-7');
      expect(bySlug.data).toHaveLength(1);
      expect(bySlug.data?.[0]?.result).toBe(`${BASE_URL}/art-7`);
      expect(bySlug.page).toEqual({
        size: 5,
        current: 1,
        total: 1,
        totalPage: 1,
      });
    });
  });

  describe('destroy', () => {
    it('deletes an existing link and returns errors: false', async () => {
      const created = await service.create({
        source: 'https://example.com/delete-me',
        slug: 'del-me',
      });
      const id = created.data!.id;

      const res = await service.destroy(id);

      expect(res.errors).toBe(false);
      expect(res.message).toBe('Link deleted');
      expect(store.links.has(id)).toBe(false);
    });

    it('throws NotFoundError when ID does not exist', async () => {
      await expect(service.destroy('non-existent-id')).rejects.toThrow(NotFoundError);
    });
  });
});

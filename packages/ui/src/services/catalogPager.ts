import type { StremioMetaPreview } from '../types/stremio';

// One cursor per open catalog. Some providers ignore skip, include overlapping
// results, or return the previous page when the requested page is out of range.
export class CatalogPager {
  private seen = new Set<string>();
  private skip = 0;
  private pending = false;
  hasMore = true;

  begin(): number | undefined {
    if (this.pending || !this.hasMore) return;
    this.pending = true;
    return this.skip;
  }

  accept(items: StremioMetaPreview[], nextSkip?: number): StremioMetaPreview[] {
    const added = items.filter(item => {
      if (!item?.id) return false;
      const key = (item.type === 'tv' ? 'series' : item.type) + ':' + item.id;
      if (this.seen.has(key)) return false;
      this.seen.add(key);
      return true;
    });
    const next = nextSkip ?? this.skip + items.length;
    this.hasMore = added.length > 0 && Number.isSafeInteger(next) && next > this.skip;
    this.skip = next;
    this.pending = false;
    return added;
  }

  finish() {
    this.pending = false;
  }
}

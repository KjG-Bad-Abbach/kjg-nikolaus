interface CollectionPage<T> {
  data: T[];
  meta?: { pagination: { pageSize: number; pageCount: number } };
}

export async function collectPages<T>(
  first: CollectionPage<T>,
  readPage: (page: number, pageSize: number) => Promise<CollectionPage<T>>,
): Promise<T[]> {
  const entries = [...first.data];
  const pagination = first.meta?.pagination;
  if (pagination) {
    for (let page = 2; page <= pagination.pageCount; page++) {
      const next = await readPage(page, pagination.pageSize);
      entries.push(...next.data);
    }
  }
  return entries;
}

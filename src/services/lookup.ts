export interface DictionaryResult {
  word: string;
  phonetic?: string;
  meanings: {
    partOfSpeech: string;
    definitions: { definition: string; example?: string }[];
  }[];
}

export interface WikipediaResult {
  title: string;
  description?: string;
  extract: string;
  thumbnailUrl?: string;
  pageUrl?: string;
}

export function cleanLookupTerm(raw: string): string {
  return (raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

export async function lookupDictionary(rawWord: string): Promise<DictionaryResult> {
  const cleaned = cleanLookupTerm(rawWord).split(/\s+/)[0] || '';
  if (!cleaned) {
    throw new Error('Select a word to look up.');
  }
  const res = await fetch(
    `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleaned.toLowerCase())}`
  );
  if (!res.ok) {
    throw new Error(res.status === 404 ? `No definition found for "${cleaned}".` : `Dictionary error (${res.status})`);
  }
  const data = await res.json();
  const first = Array.isArray(data) ? data[0] : null;
  if (!first) throw new Error(`No definition found for "${cleaned}".`);

  return {
    word: first.word || cleaned,
    phonetic: first.phonetic || first.phonetics?.find((p: any) => p?.text)?.text,
    meanings: (first.meanings || []).slice(0, 3).map((m: any) => ({
      partOfSpeech: m.partOfSpeech || '',
      definitions: (m.definitions || []).slice(0, 2).map((d: any) => ({
        definition: d.definition || '',
        example: d.example,
      })),
    })),
  };
}

export async function lookupWikipedia(rawTerm: string): Promise<WikipediaResult> {
  const term = cleanLookupTerm(rawTerm);
  if (!term) {
    throw new Error('Select a term to search Wikipedia.');
  }
  const res = await fetch(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(term.replace(/\s+/g, '_'))}`
  );
  if (!res.ok) {
    throw new Error(
      res.status === 404 ? `No Wikipedia article found for "${term}".` : `Wikipedia error (${res.status})`
    );
  }
  const data = await res.json();
  return {
    title: data.title || term,
    description: data.description,
    extract: data.extract || 'No summary available.',
    thumbnailUrl: data.thumbnail?.source,
    pageUrl: data.content_urls?.desktop?.page,
  };
}

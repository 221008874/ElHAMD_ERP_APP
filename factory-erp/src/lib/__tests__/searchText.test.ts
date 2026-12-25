import { describe, expect, test } from 'vitest';
import { matchesSearch, normalizeSearchText } from '../searchText';

describe('normalizeSearchText', () => {
  test('folds the alef variants onto a bare alef', () => {
    expect(normalizeSearchText('أحمد')).toBe(normalizeSearchText('احمد'));
    expect(normalizeSearchText('إبراهيم')).toBe(normalizeSearchText('ابراهيم'));
    expect(normalizeSearchText('آمنة')).toBe(normalizeSearchText('امنة'));
  });

  test('strips diacritics and tatweel', () => {
    expect(normalizeSearchText('مَحْمُود')).toBe('محمود');
    expect(normalizeSearchText('مـحـمـد')).toBe('محمد');
  });

  test('unifies ta marbuta, ya and hamza carriers', () => {
    expect(normalizeSearchText('أرصدة')).toBe(normalizeSearchText('ارصده'));
    expect(normalizeSearchText('مصطفى')).toBe(normalizeSearchText('مصطفي'));
    expect(normalizeSearchText('مسؤول')).toBe(normalizeSearchText('مسوول'));
  });

  test('converts Arabic-Indic and extended digits to Latin ones', () => {
    expect(normalizeSearchText('فاتورة ١٥')).toBe('فاتوره 15');
    expect(normalizeSearchText('خط ۲')).toBe('خط 2');
  });

  test('is case-insensitive and collapses whitespace', () => {
    expect(normalizeSearchText('  Stock   Level ')).toBe('stock level');
  });
});

describe('matchesSearch', () => {
  test('an empty query matches everything', () => {
    expect(matchesSearch('', 'أي شيء')).toBe(true);
    expect(matchesSearch('   ', 'أي شيء')).toBe(true);
  });

  test('matches across haystacks token by token, in any order', () => {
    expect(matchesSearch('شراء أمر', 'أوامر الشراء', '/procurement/purchase-orders')).toBe(true);
    expect(matchesSearch('موردين', 'فواتير الموردين')).toBe(true);
  });

  test('requires every token to match', () => {
    expect(matchesSearch('فاتورة عميل', 'فواتير الموردين')).toBe(false);
  });

  test('matches a Latin path fragment typed against an Arabic label', () => {
    expect(matchesSearch('inventory', 'الأرصدة', '/inventory/stock-levels')).toBe(true);
  });

  test('ignores undefined haystacks', () => {
    expect(matchesSearch('مخزون', 'المخزون', undefined)).toBe(true);
  });
});

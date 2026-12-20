import { expect, it } from 'vitest';
import { sourceReviewQuestions } from '../src/source-review-questions.js';

it('surfaces the rating heading and separate thermal scope for guarded review', () => {
  expect(sourceReviewQuestions('text_block', 'MAXIMUM OUTPUT CURRENT')).toEqual([
    expect.stringContaining('ceiling, a continuous rating or a timed rating'),
  ]);
  expect(
    sourceReviewQuestions(
      'text_block',
      '2. All specifications above are at ambient temperature of 25 °C',
    ),
  ).toEqual([
    expect.stringContaining('operating interval, a full-rating limit or a test reference'),
  ]);
  expect(sourceReviewQuestions('header', 'Operating Temperature Range')).toHaveLength(1);
  expect(
    sourceReviewQuestions('list_item', 'Fully-rated for operation at temperatures up to 45C.'),
  ).toHaveLength(1);
  expect(sourceReviewQuestions('data', 'Storage Temperature Range')).toEqual([]);
  expect(sourceReviewQuestions('data', '16.7 A')).toEqual([]);
  expect(sourceReviewQuestions('table', 'MAXIMUM OUTPUT CURRENT')).toEqual([]);
});

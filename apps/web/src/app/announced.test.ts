// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * A failure is read out by a screen reader only where its element, or one around it, says that it is one: the words and
 * the red they are set in say it to the eye alone, and a reader stays on the button that was pressed. What a page shows
 * is read from its syntax here, so a failure is found whatever it is called and however its lines are broken.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

/** How the code calls what went wrong: the names of its variables, its functions and the keys of its texts. */
const WRONG =
  /error|fail|unreach|refus|wrong|notFound|unanswered|unreadable|invalid|badPassword|trouble/i;

/** The components that say it themselves. */
const SAYS_IT = new Set(['LoadFailed', 'ReadsFailed']);

/** What is there to be read, and is no news when it is shown. */
const NO_NEWS: Readonly<Record<string, string>> = {
  "tErrors('PORTIONS_TOO_MANY')": 'the description of the field it stands under',
  "t('aiKeyUnreadable')": 'the state of a provider, in the place of whether it has a key',
  "t('aiDataPolicyRefused')": 'a note under the choice of a policy',
  'run.result.refusals.map': 'the foods an import left out, in a fold under what it came to',
};

/** The element says that it is read out as it comes: an alert, a status, or a region that is read as it changes. */
function isReadOut(element: ts.JsxElement | ts.JsxSelfClosingElement): boolean {
  const opening = ts.isJsxElement(element) ? element.openingElement : element;
  if (SAYS_IT.has(opening.tagName.getText())) return true;
  return opening.attributes.properties.some(
    (attribute) =>
      ts.isJsxAttribute(attribute) &&
      (attribute.name.getText() === 'aria-live' ||
        (attribute.name.getText() === 'role' &&
          /alert|status/.test(attribute.initializer?.getText() ?? ''))),
  );
}

/** An expression whose value is the words of a failure. */
function isWrong(shown: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(shown)) return isWrong(shown.expression);
  if (ts.isIdentifier(shown)) return WRONG.test(shown.text);
  if (ts.isPropertyAccessExpression(shown)) return WRONG.test(shown.name.text);
  if (ts.isCallExpression(shown))
    return (
      WRONG.test(shown.expression.getText()) ||
      shown.arguments.some((given) => ts.isStringLiteralLike(given) && WRONG.test(given.text))
    );
  if (ts.isConditionalExpression(shown)) return isWrong(shown.whenTrue) || isWrong(shown.whenFalse);
  // `{failed && …}` shows what is on its right, which is looked into by itself.
  if (
    ts.isBinaryExpression(shown) &&
    shown.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken
  )
    return isWrong(shown.left) || isWrong(shown.right);
  return false;
}

/** The failures a page shows with nothing around them that is read out, each as it is written. */
function silent(text: string): string[] {
  const source = ts.createSourceFile(
    'page.tsx',
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: string[] = [];
  const look = (node: ts.Node, readOut: boolean): void => {
    const here =
      readOut || ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) && isReadOut(node));
    if (
      !here &&
      ts.isJsxExpression(node) &&
      node.expression &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent)) &&
      isWrong(node.expression)
    )
      found.push(node.expression.getText().replace(/\s+/g, ' '));
    ts.forEachChild(node, (child) => look(child, here));
  };
  look(source, false);
  return found;
}

const pages = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
  .map((file) => ({ file, text: readFileSync(join(SRC, file), 'utf8') }));
const shown = pages.flatMap(({ file, text }) => silent(text).map((what) => ({ file, what })));
const excused = (what: string): string | undefined =>
  Object.keys(NO_NEWS).find((one) => what.startsWith(one));

describe('what went wrong', () => {
  it('is read out wherever a page shows it', () => {
    expect(
      shown.filter(({ what }) => !excused(what)).map(({ file, what }) => `${file}: ${what}`),
    ).toEqual([]);
  });

  it('is found whatever it is called, and only where nothing reads it out', () => {
    expect(silent('<p className="text-sm">{loginError}</p>')).toEqual(['loginError']);
    expect(silent("<CardTitle>{gone ? t('notFound') : t('loadFailed')}</CardTitle>")).toHaveLength(
      1,
    );
    expect(silent("{error && <p>{errorText(error, t('saveFailed'))}</p>}")).toHaveLength(1);
    expect(silent('<p role="alert">{error}</p>')).toEqual([]);
    expect(silent('<div role="status"><p>{failureText(run)}</p></div>')).toEqual([]);
    expect(silent("<p>{t('saved')}</p>")).toEqual([]);
  });

  it('is excused nowhere that is gone', () => {
    const used = new Set(shown.map(({ what }) => excused(what)));

    expect(Object.keys(NO_NEWS).filter((one) => !used.has(one))).toEqual([]);
  });
});

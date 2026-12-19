import { isConstantNode, isFunctionNode, isOperatorNode, isSymbolNode, parse } from 'mathjs';

const functions = new Set(['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh', 'sqrt', 'abs', 'exp', 'log', 'log10', 'log2', 'floor', 'ceil', 'round', 'min', 'max', 'sign']);

/** A bounded numeric expression of x, interpreted by mathjs; never JavaScript source. */
export function mathFunction(source: string): (x: number) => number {
  if (!source.trim() || source.length > 1024) throw new Error('Invalid expression length');
  const expression = parse(source);
  let nodes = 0;
  expression.traverse((node, _path, parent) => {
    if (++nodes > 256) throw new Error('Expression is too complex');
    if (isConstantNode(node)) {
      if (typeof node.value !== 'number' || !Number.isFinite(node.value)) throw new Error('Expected numeric constants');
    } else if (isSymbolNode(node)) {
      if (!['x', 'pi', 'e'].includes(node.name) && !(functions.has(node.name) && parent && isFunctionNode(parent) && parent.fn === node)) throw new Error('Unknown symbol');
    } else if (isFunctionNode(node)) {
      if (!isSymbolNode(node.fn) || !functions.has(node.fn.name)) throw new Error('Unsupported function');
    } else if (isOperatorNode(node)) {
      if (!['+', '-', '*', '/', '^', '%'].includes(node.op)) throw new Error('Unsupported operator');
    } else if (node.type !== 'ParenthesisNode') throw new Error('Unsupported expression');
  });
  const evaluator = expression.compile();
  return (x) => {
    const value: unknown = evaluator.evaluate(new Map([['x', x]]));
    return typeof value === 'number' && Number.isFinite(value) ? value : NaN;
  };
}

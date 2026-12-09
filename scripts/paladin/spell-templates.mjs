/** Test the token's position through the native Region API and support older measured templates. */
export function tokenInTemplate(token, template, position) {
  if (!template || token.parent !== template.parent) return false;
  const point = position ? token.getMovementOrigin(position) : {
    ...token.getCenterPoint(), elevation: token.elevation
  };
  if (typeof template.testPoint === "function") {
    const level = position?.level ?? token.level;
    return (template.includedInLevel?.(level) ?? true) && template.testPoint(point);
  }
  return template.object?.shape?.contains?.(point.x - template.x, point.y - template.y) ?? false;
}

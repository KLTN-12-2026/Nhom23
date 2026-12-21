// DISPOSABLE PROBE FILE — safe to delete.
// It was created to trace which module loads .env (answer: @prisma/client).
// Kept trivial so it never triggers network or database work again.
test('disposable probe placeholder', () => {
  expect(true).toBe(true);
});
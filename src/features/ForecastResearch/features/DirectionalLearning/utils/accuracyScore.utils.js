// Wilson's two-sided 95% score interval for the observed fraction correct.
export const getAccuracyScore = (correct, scored) => {
  if (!scored) return { correct, scored, accuracy: null, interval: null };
  const z = 1.959963984540054;
  const accuracy = correct / scored;
  const scale = 1 + z ** 2 / scored;
  const center = (accuracy + z ** 2 / (2 * scored)) / scale;
  const radius =
    (z / scale) * Math.sqrt((accuracy * (1 - accuracy) + z ** 2 / (4 * scored)) / scored);
  return {
    correct,
    scored,
    accuracy,
    interval: [correct === 0 ? 0 : center - radius, correct === scored ? 1 : center + radius],
  };
};

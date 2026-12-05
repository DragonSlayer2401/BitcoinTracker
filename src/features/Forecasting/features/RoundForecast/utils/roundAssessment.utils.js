// Older monitoring records also contained trade advice. Project their forecast
// evidence on read so the archived payload stays intact.
export const getRoundAssessment = (assessment) => {
  if (!assessment || !Object.hasOwn(assessment, 'positions')) return assessment;
  const { positions, ...forecast } = assessment;
  return forecast;
};

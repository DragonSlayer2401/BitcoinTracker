export const register = async () => {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startLocalOpeningRecorder } =
      await import('./services/research/openingRound/openingRoundScheduler.service');
    startLocalOpeningRecorder();
  }
};

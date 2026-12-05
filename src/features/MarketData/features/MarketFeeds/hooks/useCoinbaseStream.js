import { useEffect, useState } from 'react';
import { createCoinbaseFeed } from '@/services/coinbase/stream/coinbaseFeed.service';

const useCoinbaseStream = () => {
  const [snapshot, setSnapshot] = useState({ ticker: null });
  useEffect(() => {
    const feed = createCoinbaseFeed({
      channels: ['ticker', 'matches', 'heartbeat'],
      onUpdate: setSnapshot,
    });
    feed.start();
    return feed.stop;
  }, []);
  return snapshot;
};

export default useCoinbaseStream;

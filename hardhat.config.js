import { defineConfig } from 'hardhat/config';

export default defineConfig({
  networks: {
    default: {
      type: 'edr-simulated',
      hardfork: 'london',
      chainId: 1337,
    },
  },
});

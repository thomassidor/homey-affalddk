/*
 * The app's Web API. `getIcal` is public (calendar apps send no token): the secret
 * per-address token in the path is what keeps a feed private.
 */
module.exports = {
  async getIcal({ homey, params }: { homey: any; params: Record<string, string> }) {
    return homey.app.getIcal(String(params.token ?? '').replace(/\.ics$/i, ''));
  },
};

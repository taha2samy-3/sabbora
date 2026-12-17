// Dev only. React's Server Components performance track calls
// performance.measure with start times taken from the server's clock; after a
// client-side navigation these can fall before the page's timeOrigin, and the
// browser throws "'<Component>' cannot have a negative time stamp", which the
// dev overlay shows as a crash. Drop just that measurement; every other error
// still throws, and production builds never run this.
if (process.env.NODE_ENV === "development" && typeof performance !== "undefined") {
  const measure = performance.measure.bind(performance);
  performance.measure = ((...args: Parameters<Performance["measure"]>) => {
    try {
      return measure(...args);
    } catch (error) {
      if (error instanceof TypeError && /negative time ?stamp/i.test(error.message)) {
        return undefined as unknown as PerformanceMeasure;
      }
      throw error;
    }
  }) as Performance["measure"];
}

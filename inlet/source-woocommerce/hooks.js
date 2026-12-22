'use strict';
// Code the WooCommerce config cannot say on its own. Some web servers do not
// pass the Authorization header on to WordPress; WooCommerce then also takes
// the consumer key and secret as query parameters over https. The config's
// own "query" sign-in sends one parameter, so keyInQuery sends both.

const keyInQuery = (scope) => ({
  query: {
    consumer_key: String(scope.config.consumer_key || '').trim(),
    consumer_secret: String(scope.config.consumer_secret || '').trim(),
  },
});

module.exports = { keyInQuery };

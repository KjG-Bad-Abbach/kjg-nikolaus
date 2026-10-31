/**
 * booking-confirmation router
 */

import { factories } from '@strapi/strapi';

export default factories.createCoreRouter(
  'api::booking-confirmation.booking-confirmation',
  {
    only: ['find', 'findOne', 'create', 'update', 'delete'],
  }
);

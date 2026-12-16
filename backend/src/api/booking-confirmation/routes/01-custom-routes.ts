/**
 * booking-confirmation custom router
 */

export default {
  routes: [
    {
      method: 'POST',
      path: '/booking-confirmations/preview-email',
      handler: 'booking-confirmation.previewEmail',
    },
    {
      method: 'POST',
      path: '/booking-confirmations/send-emails',
      handler: 'booking-confirmation.sendEmails',
    },
  ],
};

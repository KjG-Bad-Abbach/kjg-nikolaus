// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
  namespace App {
    // interface Error {}
    interface Locals {
      user?: import('$lib/types/admin').AdminUser;
      jwt?: string;
      adminAuthentication?: Promise<import('$lib/server/adminAuth').AdminAuthentication>;
    }
    // interface PageData {}
    // interface PageState {}
    // interface Platform {}
  }
}

export {};

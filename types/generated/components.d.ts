import type { Schema, Struct } from '@strapi/strapi';

export interface SharedHours extends Struct.ComponentSchema {
  collectionName: 'components_shared_hours';
  info: {
    description: 'Weekly opening hours \u2014 each day is a string like "9:00-20:00" or "closed"';
    displayName: 'Hours';
  };
  attributes: {
    friday: Schema.Attribute.String;
    monday: Schema.Attribute.String;
    notes: Schema.Attribute.String;
    saturday: Schema.Attribute.String;
    sunday: Schema.Attribute.String;
    thursday: Schema.Attribute.String;
    tuesday: Schema.Attribute.String;
    wednesday: Schema.Attribute.String;
  };
}

export interface SharedPricing extends Struct.ComponentSchema {
  collectionName: 'components_shared_pricings';
  info: {
    description: 'One service/duration/price row \u2014 repeated per venue (e.g. 60min Thai, Couples 90min)';
    displayName: 'Pricing';
  };
  attributes: {
    durationMin: Schema.Attribute.Integer;
    notes: Schema.Attribute.String;
    priceAud: Schema.Attribute.Integer & Schema.Attribute.Required;
    serviceLabel: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        maxLength: 120;
      }>;
  };
}

export interface SharedSocialLinks extends Struct.ComponentSchema {
  collectionName: 'components_shared_social_links';
  info: {
    description: 'Venue social profile URLs';
    displayName: 'Social Links';
  };
  attributes: {
    facebook: Schema.Attribute.String;
    instagram: Schema.Attribute.String;
    tiktok: Schema.Attribute.String;
    youtube: Schema.Attribute.String;
  };
}

declare module '@strapi/strapi' {
  export module Public {
    export interface ComponentSchemas {
      'shared.hours': SharedHours;
      'shared.pricing': SharedPricing;
      'shared.social-links': SharedSocialLinks;
    }
  }
}

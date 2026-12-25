import * as bcrypt from 'bcryptjs';
import * as fs from 'fs';
import * as path from 'path';
import mongoose, { Model, Types } from 'mongoose';
import { Role } from '../common/enums/role.enum';
import { Contact, ContactSchema } from '../contacts/schemas/contact.schema';
import {
  Organisation,
  OrganisationSchema,
} from '../organisations/schemas/organisation.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { getMongoDatabaseConfig } from './database.config';

interface SeedOrg {
  name: string;
  slug: string;
}

interface SeedUser {
  name: string;
  email: string;
  role: Role;
  orgSlug: string;
}

interface SeedContact {
  name: string;
  email: string;
  tags: string[];
  optedOut: boolean;
  attributes: Record<string, string>;
}

const DEFAULT_PASSWORD = 'Password123!';

const SEED_ORGS: SeedOrg[] = [
  { name: 'Acme Corp', slug: 'acme-corp' },
  { name: 'Globex Inc', slug: 'globex-inc' },
];

const SEED_USERS: SeedUser[] = [
  {
    name: 'Alice Admin',
    email: 'admin@acme.test',
    role: Role.ORG_ADMIN,
    orgSlug: 'acme-corp',
  },
  {
    name: 'Mark Member',
    email: 'member@acme.test',
    role: Role.ORG_MEMBER,
    orgSlug: 'acme-corp',
  },
  {
    name: 'Grace Admin',
    email: 'admin@globex.test',
    role: Role.ORG_ADMIN,
    orgSlug: 'globex-inc',
  },
  {
    name: 'Greg Member',
    email: 'member@globex.test',
    role: Role.ORG_MEMBER,
    orgSlug: 'globex-inc',
  },
];

function buildAcmeContacts(): SeedContact[] {
  const contacts: SeedContact[] = [
    {
      name: 'Shared Contact',
      email: 'shared@example.com',
      tags: ['vip', 'appointment'],
      optedOut: false,
      attributes: { date: '2026-12-30' },
    },
  ];

  const firstNames = [
    'Aarav',
    'Maya',
    'Liam',
    'Sofia',
    'Noah',
    'Priya',
    'Ethan',
    'Zara',
    'Lucas',
    'Ananya',
    'Mason',
    'Chloe',
    'Rohan',
    'Hannah',
    'Owen',
    'Neha',
    'Caleb',
    'Iris',
    'Kabir',
    'Elena',
    'Dylan',
    'Meera',
    'Nathan',
    'Aria',
  ];

  firstNames.forEach((firstName, index) => {
    const num = index + 1;
    const isOptedOut = num === 3 || num === 11 || num === 19;
    const isMissingDate = num === 5 || num === 10 || num === 15 || num === 20;

    const tags: string[] = [];
    if (num % 2 === 0) tags.push('vip');
    if (num % 3 === 0 || num <= 10) tags.push('appointment');
    if (num % 4 === 0) tags.push('newsletter');
    if (tags.length === 0) tags.push('onboarding');

    contacts.push({
      name: `${firstName} Acme`,
      email: `${firstName.toLowerCase()}.${num}@acme-customer.test`,
      tags,
      optedOut: isOptedOut,
      attributes: isMissingDate
        ? {}
        : { date: `2027-01-${String((num % 25) + 1).padStart(2, '0')}` },
    });
  });

  return contacts;
}

function buildGlobexContacts(): SeedContact[] {
  const contacts: SeedContact[] = [
    {
      name: 'Shared Contact',
      email: 'shared@example.com',
      tags: ['vip', 'appointment'],
      optedOut: false,
      attributes: { date: '2027-01-05' },
    },
  ];

  const names = [
    'Vikram',
    'Julia',
    'Samir',
    'Tessa',
    'Henry',
    'Kira',
    'Devon',
    'Nadia',
    'Felix',
  ];

  names.forEach((firstName, index) => {
    const num = index + 1;
    const isOptedOut = num === 2 || num === 7;
    const isMissingDate = num === 4 || num === 8;

    const tags: string[] = ['appointment'];
    if (num % 2 === 1) tags.push('vip');
    if (num % 3 === 0) tags.push('newsletter');

    contacts.push({
      name: `${firstName} Globex`,
      email: `${firstName.toLowerCase()}.${num}@globex-customer.test`,
      tags,
      optedOut: isOptedOut,
      attributes: isMissingDate
        ? {}
        : { date: `2027-02-${String((num % 20) + 1).padStart(2, '0')}` },
    });
  });

  return contacts;
}

function loadEnvFiles(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '..', '.env'),
  ];

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;

    const content = fs.readFileSync(filePath, 'utf-8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;

      const eqIndex = line.indexOf('=');
      if (eqIndex === -1) continue;

      const key = line.slice(0, eqIndex).trim();
      const value = line
        .slice(eqIndex + 1)
        .trim()
        .replace(/^(['"])(.*)\1$/, '$2');

      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

function getOrCreateModel<T>(
  name: string,
  schema: mongoose.Schema<T>,
): Model<T> {
  const existing = mongoose.models[name] as Model<T> | undefined;
  return existing ?? mongoose.model<T>(name, schema);
}

async function seed(): Promise<void> {
  loadEnvFiles();
  const dbConfig = getMongoDatabaseConfig(process.env);

  await mongoose.connect(dbConfig.uri, {
    dbName: dbConfig.dbName,
    serverSelectionTimeoutMS: dbConfig.serverSelectionTimeoutMS,
    connectTimeoutMS: dbConfig.connectTimeoutMS,
    socketTimeoutMS: dbConfig.socketTimeoutMS,
  });

  try {
    const OrganisationModel = getOrCreateModel<Organisation>(
      Organisation.name,
      OrganisationSchema,
    );
    const UserModel = getOrCreateModel<User>(User.name, UserSchema);
    const ContactModel = getOrCreateModel<Contact>(Contact.name, ContactSchema);

    await Promise.all([
      OrganisationModel.syncIndexes(),
      UserModel.syncIndexes(),
      ContactModel.syncIndexes(),
    ]);

    const orgIdBySlug = new Map<string, Types.ObjectId>();
    for (const org of SEED_ORGS) {
      const doc = await OrganisationModel.findOneAndUpdate(
        { slug: org.slug },
        { $set: { name: org.name, slug: org.slug } },
        { upsert: true, new: true, runValidators: true },
      ).exec();
      orgIdBySlug.set(org.slug, doc._id);
    }

    const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);
    for (const user of SEED_USERS) {
      const organisationId = orgIdBySlug.get(user.orgSlug);
      if (!organisationId) {
        throw new Error(
          `Missing seeded organisation for slug: ${user.orgSlug}`,
        );
      }

      await UserModel.findOneAndUpdate(
        { email: user.email },
        {
          $set: {
            name: user.name,
            email: user.email,
            passwordHash,
            organisationId,
            role: user.role,
          },
        },
        { upsert: true, new: true, runValidators: true },
      ).exec();
    }

    const contactsByOrg: Record<string, SeedContact[]> = {
      'acme-corp': buildAcmeContacts(),
      'globex-inc': buildGlobexContacts(),
    };

    for (const [orgSlug, contacts] of Object.entries(contactsByOrg)) {
      const organisationId = orgIdBySlug.get(orgSlug);
      if (!organisationId) continue;

      for (const contact of contacts) {
        await ContactModel.findOneAndUpdate(
          { organisationId, email: contact.email },
          {
            $set: {
              organisationId,
              name: contact.name,
              email: contact.email,
              tags: contact.tags,
              optedOut: contact.optedOut,
              attributes: contact.attributes,
            },
          },
          { upsert: true, new: true, runValidators: true },
        ).exec();
      }
    }

    console.log('Seed completed successfully.');
    console.log(`Password for all seeded users: ${DEFAULT_PASSWORD}`);
    for (const user of SEED_USERS) {
      console.log(`  - [${user.orgSlug}] ${user.role}: ${user.email}`);
    }
    console.log(
      `Contacts seeded: ${contactsByOrg['acme-corp'].length} (acme-corp), ${contactsByOrg['globex-inc'].length} (globex-inc)`,
    );
  } finally {
    await mongoose.disconnect();
  }
}

void seed().catch((error: unknown) => {
  console.error('Seed failed:', error);
  process.exitCode = 1;
});

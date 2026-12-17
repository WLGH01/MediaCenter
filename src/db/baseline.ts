export const baseline = `CREATE TABLE "api_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"token" text NOT NULL UNIQUE,
	"description" text DEFAULT '' NOT NULL,
	"role" text DEFAULT 'admin' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);

CREATE TABLE "authors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL UNIQUE,
	"alt_names" text[] DEFAULT '{}'::text[] NOT NULL,
	"urls" text[] DEFAULT '{}'::text[] NOT NULL
);

CREATE TABLE "collection_media" (
	"collection_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"file_name" text NOT NULL,
	"file_path" text NOT NULL,
	"file_hash" text,
	"file_size" bigint DEFAULT 0 NOT NULL,
	"mime_type" text DEFAULT 'application/octet-stream' NOT NULL,
	"min_role" text DEFAULT 'guest' NOT NULL,
	"duration" double precision,
	"thumb_path" text,
	"embedding" vector(1024),
	"media_info" text,
	"source_meta" text,
	"source" text,
	"author_id" uuid,
	"uploader_id" uuid NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "media_tags" (
	"media_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL
);

CREATE TABLE "refresh_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"token" text NOT NULL UNIQUE,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL UNIQUE,
	"alt_names" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"username" text NOT NULL UNIQUE,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"banned" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "api_tokens_token_idx" ON "api_tokens" ("token");
CREATE UNIQUE INDEX "authors_name_idx" ON "authors" ("name");
CREATE INDEX "authors_alt_names_gin_idx" ON "authors" USING gin ("alt_names");
CREATE UNIQUE INDEX "collection_media_pk_idx" ON "collection_media" ("collection_id","media_id");
CREATE INDEX "collection_media_media_idx" ON "collection_media" ("media_id");
CREATE INDEX "collections_user_idx" ON "collections" ("user_id");
CREATE INDEX "media_uploader_idx" ON "media" ("uploader_id");
CREATE INDEX "media_mime_type_idx" ON "media" ("mime_type");
CREATE INDEX "media_title_trgm_idx" ON "media" USING gin ("title" gin_trgm_ops);
CREATE INDEX "media_desc_trgm_idx" ON "media" USING gin ("description" gin_trgm_ops);
CREATE INDEX "media_created_at_idx" ON "media" ("created_at");
CREATE INDEX "media_file_hash_idx" ON "media" ("file_hash");
CREATE INDEX "media_embedding_hnsw_idx" ON "media" USING hnsw ("embedding" vector_cosine_ops);
CREATE UNIQUE INDEX "media_tags_pk_idx" ON "media_tags" ("media_id","tag_id");
CREATE INDEX "media_tags_tag_idx" ON "media_tags" ("tag_id");
CREATE UNIQUE INDEX "refresh_tokens_token_idx" ON "refresh_tokens" ("token");
CREATE INDEX "refresh_tokens_user_idx" ON "refresh_tokens" ("user_id");
CREATE INDEX "refresh_tokens_expires_idx" ON "refresh_tokens" ("expires_at");
CREATE UNIQUE INDEX "tags_name_idx" ON "tags" ("name");
CREATE INDEX "tags_alt_names_gin_idx" ON "tags" USING gin ("alt_names");
CREATE UNIQUE INDEX "users_username_idx" ON "users" ("username");
ALTER TABLE "collection_media" ADD CONSTRAINT "collection_media_collection_id_collections_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE;
ALTER TABLE "collection_media" ADD CONSTRAINT "collection_media_media_id_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE;
ALTER TABLE "collections" ADD CONSTRAINT "collections_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
ALTER TABLE "media" ADD CONSTRAINT "media_author_id_authors_id_fkey" FOREIGN KEY ("author_id") REFERENCES "authors"("id") ON DELETE SET NULL;
ALTER TABLE "media" ADD CONSTRAINT "media_uploader_id_users_id_fkey" FOREIGN KEY ("uploader_id") REFERENCES "users"("id") ON DELETE RESTRICT;
ALTER TABLE "media_tags" ADD CONSTRAINT "media_tags_media_id_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE;
ALTER TABLE "media_tags" ADD CONSTRAINT "media_tags_tag_id_tags_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags"("id") ON DELETE CASCADE;
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;`

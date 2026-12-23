export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type SourcePlatform = "youtube" | "instagram" | "facebook" | "manual";

export type AccessMethod =
  | "youtube_data_api"
  | "meta_permitted_api"
  | "manual_url_submission"
  | "tracker_import";

export type ScanStatus =
  | "queued"
  | "running"
  | "completed"
  | "partial_failure"
  | "failed"
  | "cancelled";

export type IngestionStatus =
  | "discovered"
  | "extracting"
  | "extracted"
  | "analyzing"
  | "analyzed"
  | "failed"
  | "skipped";

export type LiveStatus = "unknown" | "live" | "edited" | "removed";

export type AssetType =
  | "audio"
  | "video_clip"
  | "frame"
  | "thumbnail"
  | "ocr_payload"
  | "metadata_snapshot";

export type ContentCategory =
  | "MEME"
  | "TROLL"
  | "PERSONAL_ATTACK"
  | "NEGATIVE_COMMENTARY"
  | "ALLEGATION"
  | "MISLEADING_CONTEXT"
  | "NEUTRAL"
  | "POSITIVE"
  | "UNCERTAIN";

export type ClaimVerificationStatus =
  | "UNVERIFIED"
  | "SUPPORTED"
  | "CONTRADICTED"
  | "MIXED"
  | "INSUFFICIENT_EVIDENCE";

export type EvidenceType =
  | "TRANSCRIPT_EXCERPT"
  | "OCR_TEXT"
  | "FRAME_CAPTURE"
  | "METADATA_MATCH"
  | "CAPTION_EXCERPT";

export type ReviewDecision =
  | "CONFIRMED"
  | "DISMISSED"
  | "RECLASSIFIED"
  | "NEEDS_FOLLOWUP"
  | "ESCALATED";

export type RemovalCaseStatus =
  | "DETECTED"
  | "TRIAGED"
  | "APPROVED"
  | "NOTICE_SENT"
  | "PLATFORM_REVIEW"
  | "STRUCK"
  | "REMOVED"
  | "REJECTED"
  | "COUNTER_NOTICE"
  | "CLOSED";

export type AppRole = "admin" | "reviewer";

export type ClientStatus = "active" | "paused" | "archived";

export type JobStatus = "pending" | "running" | "done" | "failed" | "dead" | "cancelled";

export type SearchStatus = "draft" | "active" | "paused" | "archived";

export type SearchSchedule = "manual" | "daily" | "weekly";

export type MatchStatus = "new" | "confirmed" | "dismissed" | "escalated";

export type SignalType = "keyword" | "fuzzy" | "transcript" | "ocr" | "llm";

export type MatchDecisionType = "confirmed" | "dismissed" | "escalated" | "reopened";

export type SuggestedExclusionStatus = "pending" | "accepted" | "rejected";

export type EvidenceFileKind =
  | "screenshot"
  | "html"
  | "media"
  | "metadata"
  | "comments"
  | "other";

export type SubscriptionStatus = "inactive" | "active" | "past_due" | "cancelled";

export type BillingProvider = "mock" | "stripe" | "razorpay";

export type TokenLedgerEntryType = "grant" | "consume" | "refund" | "expire" | "adjustment";

export type ReportStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "generating"
  | "generated"
  | "sent"
  | "failed"
  | "cancelled";

export type ExportFormat = "csv" | "xlsx";

export type RecipientVerificationMethod = "email" | "mobile";

export interface Database {
  public: {
    Tables: {
      targets: {
        Row: {
          id: string;
          slug: string;
          primary_name: string;
          aliases: string[];
          context_keywords: string[];
          exclusion_keywords: string[];
          disambiguation_notes: string;
          is_active: boolean;
          metadata: Json;
          client_id: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          slug: string;
          primary_name: string;
          aliases?: string[];
          context_keywords?: string[];
          exclusion_keywords?: string[];
          disambiguation_notes?: string;
          is_active?: boolean;
          metadata?: Json;
          client_id: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          slug?: string;
          primary_name?: string;
          aliases?: string[];
          context_keywords?: string[];
          exclusion_keywords?: string[];
          disambiguation_notes?: string;
          is_active?: boolean;
          metadata?: Json;
          client_id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      search_queries: {
        Row: {
          id: string;
          target_id: string;
          platform: SourcePlatform;
          query_text: string;
          include_shorts: boolean;
          is_enabled: boolean;
          priority: number;
          last_run_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          target_id: string;
          platform?: SourcePlatform;
          query_text: string;
          include_shorts?: boolean;
          is_enabled?: boolean;
          priority?: number;
          last_run_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          target_id?: string;
          platform?: SourcePlatform;
          query_text?: string;
          include_shorts?: boolean;
          is_enabled?: boolean;
          priority?: number;
          last_run_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      scan_runs: {
        Row: {
          id: string;
          target_id: string;
          client_id: string | null;
          search_id: string | null;
          platform: SourcePlatform;
          trigger_type: string;
          triggered_by: string | null;
          status: ScanStatus;
          queries_executed: number;
          videos_discovered: number;
          videos_analyzed: number;
          items_fetched: number;
          new_matches: number;
          cost_units: number;
          error_message: string | null;
          diagnostics: Json;
          started_at: string | null;
          completed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          target_id: string;
          client_id?: string | null;
          search_id?: string | null;
          platform?: SourcePlatform;
          trigger_type?: string;
          triggered_by?: string | null;
          status?: ScanStatus;
          queries_executed?: number;
          videos_discovered?: number;
          videos_analyzed?: number;
          items_fetched?: number;
          new_matches?: number;
          cost_units?: number;
          error_message?: string | null;
          diagnostics?: Json;
          started_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          target_id?: string;
          client_id?: string | null;
          search_id?: string | null;
          platform?: SourcePlatform;
          trigger_type?: string;
          triggered_by?: string | null;
          status?: ScanStatus;
          queries_executed?: number;
          videos_discovered?: number;
          videos_analyzed?: number;
          items_fetched?: number;
          new_matches?: number;
          cost_units?: number;
          error_message?: string | null;
          diagnostics?: Json;
          started_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      discovered_videos: {
        Row: {
          id: string;
          target_id: string;
          client_id: string | null;
          scan_run_id: string | null;
          platform: SourcePlatform;
          platform_video_id: string;
          canonical_url: string;
          normalized_url: string;
          access_method: AccessMethod;
          title: string;
          description: string;
          channel_id: string | null;
          channel_name: string | null;
          published_at: string | null;
          duration_seconds: number | null;
          is_short: boolean;
          language: string | null;
          ingestion_status: IngestionStatus;
          live_status: LiveStatus;
          duplicate_of_video_id: string | null;
          retry_count: number;
          last_error: string | null;
          raw_metadata: Json;
          stats_refreshed_at: string | null;
          discovered_at: string;
          last_seen_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          target_id: string;
          client_id?: string | null;
          scan_run_id?: string | null;
          platform: SourcePlatform;
          platform_video_id: string;
          canonical_url: string;
          normalized_url: string;
          access_method: AccessMethod;
          title?: string;
          description?: string;
          channel_id?: string | null;
          channel_name?: string | null;
          published_at?: string | null;
          duration_seconds?: number | null;
          is_short?: boolean;
          language?: string | null;
          ingestion_status?: IngestionStatus;
          live_status?: LiveStatus;
          duplicate_of_video_id?: string | null;
          retry_count?: number;
          last_error?: string | null;
          raw_metadata?: Json;
          stats_refreshed_at?: string | null;
          discovered_at?: string;
          last_seen_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          target_id?: string;
          client_id?: string | null;
          scan_run_id?: string | null;
          platform?: SourcePlatform;
          platform_video_id?: string;
          canonical_url?: string;
          normalized_url?: string;
          access_method?: AccessMethod;
          title?: string;
          description?: string;
          channel_id?: string | null;
          channel_name?: string | null;
          published_at?: string | null;
          duration_seconds?: number | null;
          is_short?: boolean;
          language?: string | null;
          ingestion_status?: IngestionStatus;
          live_status?: LiveStatus;
          duplicate_of_video_id?: string | null;
          retry_count?: number;
          last_error?: string | null;
          raw_metadata?: Json;
          stats_refreshed_at?: string | null;
          discovered_at?: string;
          last_seen_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      video_assets: {
        Row: {
          id: string;
          video_id: string;
          asset_type: AssetType;
          storage_bucket: string;
          storage_path: string;
          mime_type: string | null;
          byte_size: number | null;
          sha256_hash: string | null;
          perceptual_hash: string | null;
          timestamp_ms: number | null;
          ocr_text: string | null;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          video_id: string;
          asset_type: AssetType;
          storage_bucket?: string;
          storage_path: string;
          mime_type?: string | null;
          byte_size?: number | null;
          sha256_hash?: string | null;
          perceptual_hash?: string | null;
          timestamp_ms?: number | null;
          ocr_text?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          video_id?: string;
          asset_type?: AssetType;
          storage_bucket?: string;
          storage_path?: string;
          mime_type?: string | null;
          byte_size?: number | null;
          sha256_hash?: string | null;
          perceptual_hash?: string | null;
          timestamp_ms?: number | null;
          ocr_text?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      transcripts: {
        Row: {
          id: string;
          video_id: string;
          provider: string;
          model_name: string | null;
          language: string | null;
          full_text: string;
          segments: Json;
          confidence: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          video_id: string;
          provider: string;
          model_name?: string | null;
          language?: string | null;
          full_text?: string;
          segments?: Json;
          confidence?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          video_id?: string;
          provider?: string;
          model_name?: string | null;
          language?: string | null;
          full_text?: string;
          segments?: Json;
          confidence?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      analyses: {
        Row: {
          id: string;
          video_id: string;
          target_id: string;
          is_about_target: boolean;
          identity_confidence: number;
          identity_signals: Json;
          category: ContentCategory;
          category_confidence: number;
          summary: string;
          reasoning: string;
          is_ai_generated: boolean | null;
          ai_likelihood: string | null;
          manipulation_type: string | null;
          manipulation_evidence: Json | null;
          model_provider: string;
          model_name: string;
          prompt_version: string;
          raw_output: Json;
          embedding: string | null;
          embedding_sarvam: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          video_id: string;
          target_id: string;
          is_about_target?: boolean;
          identity_confidence?: number;
          identity_signals?: Json;
          category?: ContentCategory;
          category_confidence?: number;
          summary?: string;
          reasoning?: string;
          is_ai_generated?: boolean | null;
          ai_likelihood?: string | null;
          manipulation_type?: string | null;
          manipulation_evidence?: Json | null;
          model_provider: string;
          model_name: string;
          prompt_version?: string;
          raw_output?: Json;
          embedding?: string | null;
          embedding_sarvam?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          video_id?: string;
          target_id?: string;
          is_about_target?: boolean;
          identity_confidence?: number;
          identity_signals?: Json;
          category?: ContentCategory;
          category_confidence?: number;
          summary?: string;
          reasoning?: string;
          is_ai_generated?: boolean | null;
          ai_likelihood?: string | null;
          manipulation_type?: string | null;
          manipulation_evidence?: Json | null;
          model_provider?: string;
          model_name?: string;
          prompt_version?: string;
          raw_output?: Json;
          embedding?: string | null;
          embedding_sarvam?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      claims: {
        Row: {
          id: string;
          analysis_id: string;
          video_id: string;
          target_id: string;
          claim_text: string;
          verification_status: ClaimVerificationStatus;
          supporting_evidence: string;
          contradicting_evidence: string;
          unknowns: string;
          confidence: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          analysis_id: string;
          video_id: string;
          target_id: string;
          claim_text: string;
          verification_status?: ClaimVerificationStatus;
          supporting_evidence?: string;
          contradicting_evidence?: string;
          unknowns?: string;
          confidence?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          analysis_id?: string;
          video_id?: string;
          target_id?: string;
          claim_text?: string;
          verification_status?: ClaimVerificationStatus;
          supporting_evidence?: string;
          contradicting_evidence?: string;
          unknowns?: string;
          confidence?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      evidence: {
        Row: {
          id: string;
          analysis_id: string;
          claim_id: string | null;
          video_id: string;
          video_asset_id: string | null;
          evidence_type: EvidenceType;
          excerpt: string;
          timestamp_start_ms: number | null;
          timestamp_end_ms: number | null;
          source_url: string | null;
          confidence: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          analysis_id: string;
          claim_id?: string | null;
          video_id: string;
          video_asset_id?: string | null;
          evidence_type: EvidenceType;
          excerpt: string;
          timestamp_start_ms?: number | null;
          timestamp_end_ms?: number | null;
          source_url?: string | null;
          confidence?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          analysis_id?: string;
          claim_id?: string | null;
          video_id?: string;
          video_asset_id?: string | null;
          evidence_type?: EvidenceType;
          excerpt?: string;
          timestamp_start_ms?: number | null;
          timestamp_end_ms?: number | null;
          source_url?: string | null;
          confidence?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      review_actions: {
        Row: {
          id: string;
          video_id: string;
          analysis_id: string | null;
          reviewer_id: string;
          decision: ReviewDecision;
          override_category: ContentCategory | null;
          notes: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          video_id: string;
          analysis_id?: string | null;
          reviewer_id: string;
          decision: ReviewDecision;
          override_category?: ContentCategory | null;
          notes?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          video_id?: string;
          analysis_id?: string | null;
          reviewer_id?: string;
          decision?: ReviewDecision;
          override_category?: ContentCategory | null;
          notes?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      monitoring_reports: {
        Row: {
          id: string;
          target_id: string;
          scan_run_id: string | null;
          total_videos: number;
          adverse_videos: number;
          storage_bucket: string;
          csv_storage_path: string | null;
          xlsx_storage_path: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          target_id: string;
          scan_run_id?: string | null;
          total_videos?: number;
          adverse_videos?: number;
          storage_bucket?: string;
          csv_storage_path?: string | null;
          xlsx_storage_path?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          target_id?: string;
          scan_run_id?: string | null;
          total_videos?: number;
          adverse_videos?: number;
          storage_bucket?: string;
          csv_storage_path?: string | null;
          xlsx_storage_path?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      removal_cases: {
        Row: {
          id: string;
          video_id: string;
          analysis_id: string | null;
          status: RemovalCaseStatus;
          notice_sent_at: string | null;
          platform_response_at: string | null;
          strike_date: string | null;
          removal_date: string | null;
          reported: boolean;
          removed: boolean;
          screenshot_path: string | null;
          billing_tag: string | null;
          platform_ticket_id: string | null;
          assigned_to: string | null;
          notes: string;
          evidence_pack_path: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          video_id: string;
          analysis_id?: string | null;
          status?: RemovalCaseStatus;
          notice_sent_at?: string | null;
          platform_response_at?: string | null;
          strike_date?: string | null;
          removal_date?: string | null;
          reported?: boolean;
          removed?: boolean;
          screenshot_path?: string | null;
          billing_tag?: string | null;
          platform_ticket_id?: string | null;
          assigned_to?: string | null;
          notes?: string;
          evidence_pack_path?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          video_id?: string;
          analysis_id?: string | null;
          status?: RemovalCaseStatus;
          notice_sent_at?: string | null;
          platform_response_at?: string | null;
          strike_date?: string | null;
          removal_date?: string | null;
          reported?: boolean;
          removed?: boolean;
          screenshot_path?: string | null;
          billing_tag?: string | null;
          platform_ticket_id?: string | null;
          assigned_to?: string | null;
          notes?: string;
          evidence_pack_path?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      clients: {
        Row: {
          id: string;
          slug: string;
          name: string;
          owner_user_id: string | null;
          status: ClientStatus;
          categories: string[];
          platforms: string[];
          languages: string[];
          retention_days: number | null;
          max_searches: number | null;
          max_scans_per_day: number | null;
          monthly_spend_cap_cents: number | null;
          metadata: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          slug: string;
          name: string;
          owner_user_id?: string | null;
          status?: ClientStatus;
          categories?: string[];
          platforms?: string[];
          languages?: string[];
          retention_days?: number | null;
          max_searches?: number | null;
          max_scans_per_day?: number | null;
          monthly_spend_cap_cents?: number | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          slug?: string;
          name?: string;
          owner_user_id?: string | null;
          status?: ClientStatus;
          categories?: string[];
          platforms?: string[];
          languages?: string[];
          retention_days?: number | null;
          max_searches?: number | null;
          max_scans_per_day?: number | null;
          monthly_spend_cap_cents?: number | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      app_users: {
        Row: {
          id: string;
          email: string | null;
          full_name: string | null;
          role: AppRole;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email?: string | null;
          full_name?: string | null;
          role?: AppRole;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string | null;
          full_name?: string | null;
          role?: AppRole;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_client_assignments: {
        Row: {
          id: string;
          user_id: string;
          client_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          client_id: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          client_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      audit_events: {
        Row: {
          id: number;
          client_id: string | null;
          actor_id: string | null;
          action: string;
          entity_type: string | null;
          entity_id: string | null;
          detail: Json;
          created_at: string;
        };
        Insert: {
          id?: number;
          client_id?: string | null;
          actor_id?: string | null;
          action: string;
          entity_type?: string | null;
          entity_id?: string | null;
          detail?: Json;
          created_at?: string;
        };
        Update: {
          id?: number;
          client_id?: string | null;
          actor_id?: string | null;
          action?: string;
          entity_type?: string | null;
          entity_id?: string | null;
          detail?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      protected_entity: {
        Row: {
          id: string;
          client_id: string;
          name: string;
          entity_type: string;
          aliases: string[];
          handles: Json;
          official_accounts: Json;
          is_primary: boolean;
          metadata: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          name: string;
          entity_type?: string;
          aliases?: string[];
          handles?: Json;
          official_accounts?: Json;
          is_primary?: boolean;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          name?: string;
          entity_type?: string;
          aliases?: string[];
          handles?: Json;
          official_accounts?: Json;
          is_primary?: boolean;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      job_queue: {
        Row: {
          id: number;
          client_id: string | null;
          queue: string;
          job_type: string;
          payload: Json;
          status: JobStatus;
          priority: number;
          attempts: number;
          max_attempts: number;
          run_after: string;
          locked_at: string | null;
          locked_by: string | null;
          last_error: string | null;
          result: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: number;
          client_id?: string | null;
          queue: string;
          job_type: string;
          payload?: Json;
          status?: JobStatus;
          priority?: number;
          attempts?: number;
          max_attempts?: number;
          run_after?: string;
          locked_at?: string | null;
          locked_by?: string | null;
          last_error?: string | null;
          result?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: number;
          client_id?: string | null;
          queue?: string;
          job_type?: string;
          payload?: Json;
          status?: JobStatus;
          priority?: number;
          attempts?: number;
          max_attempts?: number;
          run_after?: string;
          locked_at?: string | null;
          locked_by?: string | null;
          last_error?: string | null;
          result?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      search: {
        Row: {
          id: string;
          client_id: string;
          owner_id: string | null;
          category: string;
          name: string;
          status: SearchStatus;
          keywords: string;
          approved_variants: Json;
          exclusion_keywords: string[];
          exclusion_accounts: string[];
          exclusion_domains: string[];
          platforms: string[];
          languages: string[];
          schedule: SearchSchedule;
          interval_hours: number | null;
          back_search_from: string | null;
          back_search_to: string | null;
          confidence_threshold: number;
          linked_entity_ids: string[];
          monitored_names: string[];
          last_run_at: string | null;
          next_run_at: string | null;
          last_run_status: string | null;
          last_run_error: string | null;
          metadata: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          owner_id?: string | null;
          category: string;
          name: string;
          status?: SearchStatus;
          keywords: string;
          approved_variants?: Json;
          exclusion_keywords?: string[];
          exclusion_accounts?: string[];
          exclusion_domains?: string[];
          platforms?: string[];
          languages?: string[];
          schedule?: SearchSchedule;
          interval_hours?: number | null;
          back_search_from?: string | null;
          back_search_to?: string | null;
          confidence_threshold?: number;
          linked_entity_ids?: string[];
          monitored_names?: string[];
          last_run_at?: string | null;
          next_run_at?: string | null;
          last_run_status?: string | null;
          last_run_error?: string | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          owner_id?: string | null;
          category?: string;
          name?: string;
          status?: SearchStatus;
          keywords?: string;
          approved_variants?: Json;
          exclusion_keywords?: string[];
          exclusion_accounts?: string[];
          exclusion_domains?: string[];
          platforms?: string[];
          languages?: string[];
          schedule?: SearchSchedule;
          interval_hours?: number | null;
          back_search_from?: string | null;
          back_search_to?: string | null;
          confidence_threshold?: number;
          linked_entity_ids?: string[];
          monitored_names?: string[];
          last_run_at?: string | null;
          next_run_at?: string | null;
          last_run_status?: string | null;
          last_run_error?: string | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      search_template: {
        Row: {
          id: string;
          category: string;
          name: string;
          description: string;
          keywords: string;
          exclusion_keywords: string[];
          exclusion_accounts: string[];
          exclusion_domains: string[];
          platforms: string[];
          languages: string[];
          confidence_threshold: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          category: string;
          name: string;
          description?: string;
          keywords?: string;
          exclusion_keywords?: string[];
          exclusion_accounts?: string[];
          exclusion_domains?: string[];
          platforms?: string[];
          languages?: string[];
          confidence_threshold?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          category?: string;
          name?: string;
          description?: string;
          keywords?: string;
          exclusion_keywords?: string[];
          exclusion_accounts?: string[];
          exclusion_domains?: string[];
          platforms?: string[];
          languages?: string[];
          confidence_threshold?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      connector_config: {
        Row: {
          platform: string;
          enabled: boolean;
          rate_limit_per_minute: number;
          daily_quota_units: number | null;
          metadata: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          platform: string;
          enabled?: boolean;
          rate_limit_per_minute?: number;
          daily_quota_units?: number | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          platform?: string;
          enabled?: boolean;
          rate_limit_per_minute?: number;
          daily_quota_units?: number | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      content_item_search: {
        Row: {
          id: string;
          content_item_id: string;
          search_id: string;
          scan_run_id: string | null;
          first_seen_at: string;
          last_seen_at: string;
        };
        Insert: {
          id?: string;
          content_item_id: string;
          search_id: string;
          scan_run_id?: string | null;
          first_seen_at?: string;
          last_seen_at?: string;
        };
        Update: {
          id?: string;
          content_item_id?: string;
          search_id?: string;
          scan_run_id?: string | null;
          first_seen_at?: string;
          last_seen_at?: string;
        };
        Relationships: [];
      };
      match: {
        Row: {
          id: string;
          client_id: string;
          search_id: string;
          content_item_id: string;
          scan_run_id: string | null;
          confidence: number;
          status: MatchStatus;
          why_matched: string;
          labels: string[];
          metadata: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          search_id: string;
          content_item_id: string;
          scan_run_id?: string | null;
          confidence?: number;
          status?: MatchStatus;
          why_matched?: string;
          labels?: string[];
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          search_id?: string;
          content_item_id?: string;
          scan_run_id?: string | null;
          confidence?: number;
          status?: MatchStatus;
          why_matched?: string;
          labels?: string[];
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      signal: {
        Row: {
          id: string;
          match_id: string;
          client_id: string;
          signal_type: SignalType;
          strength: number;
          weight: number;
          contribution: number;
          detail: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          match_id: string;
          client_id: string;
          signal_type: SignalType;
          strength?: number;
          weight?: number;
          contribution?: number;
          detail?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          match_id?: string;
          client_id?: string;
          signal_type?: SignalType;
          strength?: number;
          weight?: number;
          contribution?: number;
          detail?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      exclusion_event: {
        Row: {
          id: string;
          client_id: string;
          search_id: string | null;
          content_item_id: string | null;
          rule_type: string;
          rule_value: string;
          detail: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          search_id?: string | null;
          content_item_id?: string | null;
          rule_type: string;
          rule_value?: string;
          detail?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          search_id?: string | null;
          content_item_id?: string | null;
          rule_type?: string;
          rule_value?: string;
          detail?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      match_decision: {
        Row: {
          id: string;
          match_id: string;
          client_id: string;
          actor_id: string | null;
          decision: MatchDecisionType;
          reason_code: string;
          reason: string;
          labels: string[];
          created_at: string;
        };
        Insert: {
          id?: string;
          match_id: string;
          client_id: string;
          actor_id?: string | null;
          decision: MatchDecisionType;
          reason_code?: string;
          reason?: string;
          labels?: string[];
          created_at?: string;
        };
        Update: {
          id?: string;
          match_id?: string;
          client_id?: string;
          actor_id?: string | null;
          decision?: MatchDecisionType;
          reason_code?: string;
          reason?: string;
          labels?: string[];
          created_at?: string;
        };
        Relationships: [];
      };
      match_comment: {
        Row: {
          id: string;
          match_id: string;
          client_id: string;
          author_id: string | null;
          body: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          match_id: string;
          client_id: string;
          author_id?: string | null;
          body: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          match_id?: string;
          client_id?: string;
          author_id?: string | null;
          body?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      suggested_exclusion: {
        Row: {
          id: string;
          client_id: string;
          search_id: string;
          match_id: string | null;
          rule_type: string;
          rule_value: string;
          reason: string;
          status: SuggestedExclusionStatus;
          created_by: string | null;
          decided_by: string | null;
          decided_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          search_id: string;
          match_id?: string | null;
          rule_type: string;
          rule_value: string;
          reason?: string;
          status?: SuggestedExclusionStatus;
          created_by?: string | null;
          decided_by?: string | null;
          decided_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          search_id?: string;
          match_id?: string | null;
          rule_type?: string;
          rule_value?: string;
          reason?: string;
          status?: SuggestedExclusionStatus;
          created_by?: string | null;
          decided_by?: string | null;
          decided_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      evidence_pack: {
        Row: {
          id: string;
          match_id: string;
          client_id: string;
          version: number;
          captured_by: string | null;
          captured_at: string;
          tool_version: string;
          manifest: Json;
          storage_bucket: string | null;
          storage_path: string | null;
          byte_size: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          match_id: string;
          client_id: string;
          version: number;
          captured_by?: string | null;
          captured_at?: string;
          tool_version: string;
          manifest?: Json;
          storage_bucket?: string | null;
          storage_path?: string | null;
          byte_size?: number | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          match_id?: string;
          client_id?: string;
          version?: number;
          captured_by?: string | null;
          captured_at?: string;
          tool_version?: string;
          manifest?: Json;
          storage_bucket?: string | null;
          storage_path?: string | null;
          byte_size?: number | null;
          created_at?: string;
        };
        Relationships: [];
      };
      evidence_file: {
        Row: {
          id: string;
          pack_id: string;
          kind: EvidenceFileKind;
          file_name: string;
          storage_bucket: string;
          storage_path: string;
          mime_type: string | null;
          sha256: string;
          byte_size: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          pack_id: string;
          kind: EvidenceFileKind;
          file_name: string;
          storage_bucket: string;
          storage_path: string;
          mime_type?: string | null;
          sha256: string;
          byte_size: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          pack_id?: string;
          kind?: EvidenceFileKind;
          file_name?: string;
          storage_bucket?: string;
          storage_path?: string;
          mime_type?: string | null;
          sha256?: string;
          byte_size?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      export_preset: {
        Row: {
          id: string;
          client_id: string;
          name: string;
          format: ExportFormat;
          columns: string[];
          filters: Json;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          name: string;
          format?: ExportFormat;
          columns?: string[];
          filters?: Json;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          name?: string;
          format?: ExportFormat;
          columns?: string[];
          filters?: Json;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      period_report: {
        Row: {
          id: string;
          client_id: string;
          search_id: string | null;
          title: string;
          period_start: string;
          period_end: string;
          preset_id: string | null;
          schedule_id: string | null;
          status: ReportStatus;
          filters: Json;
          row_count: number | null;
          storage_bucket: string | null;
          storage_path: string | null;
          sha256: string | null;
          created_by: string | null;
          approved_by: string | null;
          approved_at: string | null;
          sent_at: string | null;
          error: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          search_id?: string | null;
          title: string;
          period_start: string;
          period_end: string;
          preset_id?: string | null;
          schedule_id?: string | null;
          status?: ReportStatus;
          filters?: Json;
          row_count?: number | null;
          storage_bucket?: string | null;
          storage_path?: string | null;
          sha256?: string | null;
          created_by?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          sent_at?: string | null;
          error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          search_id?: string | null;
          title?: string;
          period_start?: string;
          period_end?: string;
          preset_id?: string | null;
          schedule_id?: string | null;
          status?: ReportStatus;
          filters?: Json;
          row_count?: number | null;
          storage_bucket?: string | null;
          storage_path?: string | null;
          sha256?: string | null;
          created_by?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          sent_at?: string | null;
          error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      export_schedule: {
        Row: {
          id: string;
          client_id: string;
          preset_id: string;
          name: string;
          enabled: boolean;
          cadence: "daily" | "weekly";
          weekday: number | null;
          hour_utc: number;
          next_run_at: string | null;
          last_run_at: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          preset_id: string;
          name: string;
          enabled?: boolean;
          cadence: "daily" | "weekly";
          weekday?: number | null;
          hour_utc?: number;
          next_run_at?: string | null;
          last_run_at?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          preset_id?: string;
          name?: string;
          enabled?: boolean;
          cadence?: "daily" | "weekly";
          weekday?: number | null;
          hour_utc?: number;
          next_run_at?: string | null;
          last_run_at?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      report_recipient: {
        Row: {
          id: string;
          client_id: string;
          method: RecipientVerificationMethod;
          address: string;
          display_name: string | null;
          verified_at: string | null;
          verification_code_hash: string | null;
          verification_expires_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          method: RecipientVerificationMethod;
          address: string;
          display_name?: string | null;
          verified_at?: string | null;
          verification_code_hash?: string | null;
          verification_expires_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          method?: RecipientVerificationMethod;
          address?: string;
          display_name?: string | null;
          verified_at?: string | null;
          verification_code_hash?: string | null;
          verification_expires_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      report_delivery: {
        Row: {
          id: string;
          report_id: string;
          recipient_id: string;
          status: "queued" | "sent" | "failed";
          provider: string | null;
          provider_message_id: string | null;
          error: string | null;
          sent_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          report_id: string;
          recipient_id: string;
          status?: "queued" | "sent" | "failed";
          provider?: string | null;
          provider_message_id?: string | null;
          error?: string | null;
          sent_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          report_id?: string;
          recipient_id?: string;
          status?: "queued" | "sent" | "failed";
          provider?: string | null;
          provider_message_id?: string | null;
          error?: string | null;
          sent_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      export_audit: {
        Row: {
          id: number;
          client_id: string;
          actor_id: string | null;
          report_id: string | null;
          action: string;
          format: ExportFormat | null;
          row_count: number | null;
          filter: Json;
          storage_path: string | null;
          sha256: string | null;
          created_at: string;
        };
        Insert: {
          id?: number;
          client_id: string;
          actor_id?: string | null;
          report_id?: string | null;
          action: string;
          format?: ExportFormat | null;
          row_count?: number | null;
          filter?: Json;
          storage_path?: string | null;
          sha256?: string | null;
          created_at?: string;
        };
        Update: never;
        Relationships: [];
      };
      plans: {
        Row: {
          id: string;
          name: string;
          description: string;
          price_cents: number;
          currency: string;
          billing_interval: string;
          monthly_tokens: number;
          monthly_queries: number;
          max_active_agents: number;
          max_names_per_agent: number;
          allowed_platforms: string[];
          allowed_schedules: string[];
          min_interval_hours: number;
          features: Json;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          name: string;
          description?: string;
          price_cents: number;
          currency?: string;
          billing_interval?: string;
          monthly_tokens: number;
          monthly_queries: number;
          max_active_agents: number;
          max_names_per_agent: number;
          allowed_platforms?: string[];
          allowed_schedules?: string[];
          min_interval_hours?: number;
          features?: Json;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          description?: string;
          price_cents?: number;
          currency?: string;
          billing_interval?: string;
          monthly_tokens?: number;
          monthly_queries?: number;
          max_active_agents?: number;
          max_names_per_agent?: number;
          allowed_platforms?: string[];
          allowed_schedules?: string[];
          min_interval_hours?: number;
          features?: Json;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      subscriptions: {
        Row: {
          id: string;
          client_id: string;
          user_id: string;
          plan_id: string;
          status: SubscriptionStatus;
          provider: BillingProvider;
          provider_customer_id: string | null;
          provider_subscription_id: string | null;
          current_period_start: string | null;
          current_period_end: string | null;
          cancel_at_period_end: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          user_id: string;
          plan_id: string;
          status?: SubscriptionStatus;
          provider?: BillingProvider;
          provider_customer_id?: string | null;
          provider_subscription_id?: string | null;
          current_period_start?: string | null;
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          user_id?: string;
          plan_id?: string;
          status?: SubscriptionStatus;
          provider?: BillingProvider;
          provider_customer_id?: string | null;
          provider_subscription_id?: string | null;
          current_period_start?: string | null;
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      billing_events: {
        Row: {
          id: string;
          client_id: string;
          user_id: string | null;
          subscription_id: string | null;
          provider: string;
          event_type: string;
          amount_cents: number;
          currency: string;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          user_id?: string | null;
          subscription_id?: string | null;
          provider?: string;
          event_type: string;
          amount_cents?: number;
          currency?: string;
          metadata?: Json;
          created_at?: string;
        };
        Update: never;
        Relationships: [];
      };
      token_accounts: {
        Row: {
          client_id: string;
          user_id: string;
          token_balance: number;
          monthly_token_allowance: number;
          tokens_used_this_period: number;
          query_balance: number;
          monthly_query_allowance: number;
          queries_used_this_period: number;
          period_start: string | null;
          period_end: string | null;
          updated_at: string;
        };
        Insert: {
          client_id: string;
          user_id: string;
          token_balance?: number;
          monthly_token_allowance?: number;
          tokens_used_this_period?: number;
          query_balance?: number;
          monthly_query_allowance?: number;
          queries_used_this_period?: number;
          period_start?: string | null;
          period_end?: string | null;
          updated_at?: string;
        };
        Update: {
          client_id?: string;
          user_id?: string;
          token_balance?: number;
          monthly_token_allowance?: number;
          tokens_used_this_period?: number;
          query_balance?: number;
          monthly_query_allowance?: number;
          queries_used_this_period?: number;
          period_start?: string | null;
          period_end?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      token_ledger: {
        Row: {
          id: number;
          client_id: string;
          user_id: string | null;
          entry_type: TokenLedgerEntryType;
          token_delta: number;
          query_delta: number;
          balance_after: number;
          query_balance_after: number;
          action: string;
          reference_type: string | null;
          reference_id: string | null;
          provider_tokens_used: number | null;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: number;
          client_id: string;
          user_id?: string | null;
          entry_type: TokenLedgerEntryType;
          token_delta: number;
          query_delta?: number;
          balance_after: number;
          query_balance_after: number;
          action: string;
          reference_type?: string | null;
          reference_id?: string | null;
          provider_tokens_used?: number | null;
          metadata?: Json;
          created_at?: string;
        };
        Update: never;
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      search_analyses_semantic_sarvam: {
        Args: {
          query_embedding: string;
          match_target_id?: string | null;
          match_count?: number;
          min_similarity?: number;
        };
        Returns: Array<{
          video_id: string;
          analysis_id: string;
          similarity: number;
        }>;
      };
      search_videos_fulltext: {
        Args: {
          search_query: string;
          match_target_id?: string | null;
          match_count?: number;
        };
        Returns: Array<{
          video_id: string;
          rank: number;
        }>;
      };
      claim_jobs: {
        Args: {
          p_queue: string;
          p_limit?: number;
          p_worker?: string;
        };
        Returns: Array<{
          id: number;
          client_id: string | null;
          queue: string;
          job_type: string;
          payload: Json;
          status: JobStatus;
          priority: number;
          attempts: number;
          max_attempts: number;
          run_after: string;
          locked_at: string | null;
          locked_by: string | null;
          last_error: string | null;
          result: Json | null;
          created_at: string;
          updated_at: string;
        }>;
      };
      enqueue_due_export_jobs: {
        Args: {
          p_now?: string;
          p_limit?: number;
        };
        Returns: number;
      };
      grant_plan_credits: {
        Args: {
          p_client_id: string;
          p_user_id: string;
          p_tokens: number;
          p_queries: number;
          p_action: string;
          p_period_start: string;
          p_period_end: string;
          p_reference_id?: string | null;
          p_metadata?: Json;
        };
        Returns: Database["public"]["Tables"]["token_accounts"]["Row"];
      };
      consume_usage_credits: {
        Args: {
          p_client_id: string;
          p_user_id: string | null;
          p_tokens: number;
          p_queries: number;
          p_action: string;
          p_reference_type?: string | null;
          p_reference_id?: string | null;
          p_provider_tokens?: number | null;
          p_metadata?: Json;
        };
        Returns: Database["public"]["Tables"]["token_accounts"]["Row"];
      };
    };
    Enums: {
      source_platform: SourcePlatform;
      access_method: AccessMethod;
      scan_status: ScanStatus;
      ingestion_status: IngestionStatus;
      asset_type: AssetType;
      content_category: ContentCategory;
      claim_verification_status: ClaimVerificationStatus;
      evidence_type: EvidenceType;
      review_decision: ReviewDecision;
      removal_case_status: RemovalCaseStatus;
      app_role: AppRole;
      client_status: ClientStatus;
      job_status: JobStatus;
      search_status: SearchStatus;
      search_schedule: SearchSchedule;
      match_status: MatchStatus;
      signal_type: SignalType;
      evidence_file_kind: EvidenceFileKind;
      report_status: ReportStatus;
      export_format: ExportFormat;
      recipient_verification_method: RecipientVerificationMethod;
    };
    CompositeTypes: Record<string, never>;
  };
}


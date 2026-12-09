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
          platform: SourcePlatform;
          trigger_type: string;
          triggered_by: string | null;
          status: ScanStatus;
          queries_executed: number;
          videos_discovered: number;
          videos_analyzed: number;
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
          platform?: SourcePlatform;
          trigger_type?: string;
          triggered_by?: string | null;
          status?: ScanStatus;
          queries_executed?: number;
          videos_discovered?: number;
          videos_analyzed?: number;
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
          platform?: SourcePlatform;
          trigger_type?: string;
          triggered_by?: string | null;
          status?: ScanStatus;
          queries_executed?: number;
          videos_discovered?: number;
          videos_analyzed?: number;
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
          duplicate_of_video_id: string | null;
          retry_count: number;
          last_error: string | null;
          raw_metadata: Json;
          stats_refreshed_at: string | null;
          discovered_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          target_id: string;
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
          duplicate_of_video_id?: string | null;
          retry_count?: number;
          last_error?: string | null;
          raw_metadata?: Json;
          stats_refreshed_at?: string | null;
          discovered_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          target_id?: string;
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
          duplicate_of_video_id?: string | null;
          retry_count?: number;
          last_error?: string | null;
          raw_metadata?: Json;
          stats_refreshed_at?: string | null;
          discovered_at?: string;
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
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      search_analyses_semantic: {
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
    };
    CompositeTypes: Record<string, never>;
  };
}


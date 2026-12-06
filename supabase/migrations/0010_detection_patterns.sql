
-- 0010_detection_patterns.sql
--
-- Expand detection coverage for the Acharya Prashant target.
--
-- Includes:
--   1. English exposé / controversy search patterns
--   2. Hindi (Devanagari) search patterns
--   3. Hinglish (Roman Hindi) search patterns
--   4. Hashtag queries
--   5. Name / spelling variants
--   6. Malayalam search variants
--   7. Target alias expansion for identity resolution
--
-- IMPORTANT:
-- These are discovery patterns, not assertions that allegations are true.
-- Critical commentary, opinions, allegations and factual claims must be
-- classified separately by downstream detection logic.
--
-- Additive and idempotent; safe to re-run.


-- ============================================================
-- 1. DISCOVERY QUERIES
-- ============================================================

INSERT INTO public.search_queries (
    target_id,
    platform,
    query_text,
    include_shorts,
    is_enabled,
    priority
)
SELECT
    t.id,
    q.platform::public.source_platform,
    q.query_text,
    TRUE,
    TRUE,
    q.priority
FROM public.targets t
CROSS JOIN (
    VALUES

    -- ========================================================
    -- ENGLISH: EXPOSE / CONTROVERSY
    -- ========================================================

    ('youtube', '"Acharya Prashant" controversy', 36),
    ('youtube', '"Acharya Prashant" "truth revealed" OR "reality check"', 37),
    ('youtube', '"Acharya Prashant" "under investigation" OR inquiry OR FIR', 38),
    ('youtube', '"Acharya Prashant" financial OR fees OR donation controversy', 39),
    ('youtube', '"Acharya Prashant" "business model" OR "money making"', 40),
    ('youtube', '"Acharya Prashant" "fact check" OR "fact-check"', 41),
    ('youtube', '"Acharya Prashant" "Gita teachings" criticism', 42),
    ('youtube', '"Acharya Prashant" contradictions', 43),
    ('youtube', '"Acharya Prashant" "claims vs evidence" OR "false claims"', 44),
    ('youtube', '"Acharya Prashant" "public debate"', 45),
    ('youtube', '"Acharya Prashant" authenticity OR "organization transparency"', 46),
    ('youtube', '"Acharya Prashant" "Sandeep Maheshwari" controversy', 47),
    ('youtube', '"Acharya Prashant" "Shruti" "Smriti" debate', 48),
    ('youtube', '"Acharya Prashant" "questions and answers"', 49),

    -- English: accusation / exposé vocabulary

    ('youtube', '"Acharya Prashant" exposed', 50),
    ('youtube', '"Acharya Prashant" scam OR fraud OR scammer', 51),
    ('youtube', '"Acharya Prashant" "fake guru" OR "fraud guru"', 52),
    ('youtube', '"Acharya Prashant" liar OR hypocrite', 53),
    ('youtube', '"Acharya Prashant" "dark side"', 54),
    ('youtube', '"Acharya Prashant" debunked', 55),
    ('youtube', '"Acharya Prashant" "cult leader" OR "cult psychology"', 56),
    ('youtube', '"Acharya Prashant" brainwashing OR manipulation', 57),
    ('youtube', '"Acharya Prashant" "truth exposed" OR "hidden truth"', 58),
    ('youtube', '"Acharya Prashant" "Sandeep Maheshwari" exposed', 59),

    -- ========================================================
    -- HINDI: DEVANAGARI SEARCH PATTERNS
    -- ========================================================

    -- Exposé / controversy

    ('youtube', 'आचार्य प्रशांत का पर्दाफाश', 100),
    ('youtube', 'आचार्य प्रशांत की सच्चाई उजागर', 101),
    ('youtube', 'आचार्य प्रशांत का असली चेहरा', 102),
    ('youtube', 'आचार्य प्रशांत की पोल खुल गई', 103),
    ('youtube', 'आचार्य प्रशांत का बड़ा खुलासा', 104),
    ('youtube', 'आचार्य प्रशांत बेनकाब', 105),
    ('youtube', 'आचार्य प्रशांत की हकीकत', 106),
    ('youtube', 'आचार्य प्रशांत का सच क्या है', 107),
    ('youtube', 'आचार्य प्रशांत की असलियत', 108),
    ('youtube', 'आचार्य प्रशांत पर गंभीर सवाल', 109),
    ('youtube', 'आचार्य प्रशांत की कथनी और करनी', 110),
    ('youtube', 'आचार्य प्रशांत के दावों की पड़ताल', 111),

    -- Hindi: financial allegations

    ('youtube', 'आचार्य प्रशांत स्कैम', 112),
    ('youtube', 'आचार्य प्रशांत घोटाला', 113),
    ('youtube', 'आचार्य प्रशांत फ्रॉड', 114),
    ('youtube', 'आचार्य प्रशांत धोखाधड़ी', 115),
    ('youtube', 'आचार्य प्रशांत फीस विवाद', 116),
    ('youtube', 'आचार्य प्रशांत डोनेशन विवाद', 117),
    ('youtube', 'आचार्य प्रशांत पैसे कैसे कमाते हैं', 118),
    ('youtube', 'आचार्य प्रशांत संस्था की कमाई', 119),
    ('youtube', 'आचार्य प्रशांत आर्थिक मॉडल', 120),

    -- Hindi: guru / credibility allegations

    ('youtube', 'आचार्य प्रशांत फर्जी गुरु', 121),
    ('youtube', 'आचार्य प्रशांत नकली गुरु', 122),
    ('youtube', 'आचार्य प्रशांत ढोंगी गुरु', 123),
    ('youtube', 'आचार्य प्रशांत पाखंडी गुरु', 124),
    ('youtube', 'आचार्य प्रशांत स्वयंभू आचार्य', 125),
    ('youtube', 'आचार्य प्रशांत का ढोंग', 126),
    ('youtube', 'आचार्य प्रशांत का पाखंड', 127),
    ('youtube', 'आचार्य प्रशांत झूठे दावे', 128),

    -- Hindi: cult / psychology

    ('youtube', 'आचार्य प्रशांत कल्ट', 129),
    ('youtube', 'आचार्य प्रशांत कल्ट लीडर', 130),
    ('youtube', 'आचार्य प्रशांत ब्रेनवॉशिंग', 131),
    ('youtube', 'आचार्य प्रशांत मानसिक नियंत्रण', 132),
    ('youtube', 'आचार्य प्रशांत मनोवैज्ञानिक हेरफेर', 133),
    ('youtube', 'आचार्य प्रशांत अंधभक्ति', 134),
    ('youtube', 'आध्यात्मिकता या मानसिक नियंत्रण', 135),
    ('youtube', 'गीता सेशन या कल्ट सेशन', 136),

    -- Hindi: scriptures / teachings

    ('youtube', 'आचार्य प्रशांत श्रुति स्मृति विवाद', 137),
    ('youtube', 'आचार्य प्रशांत गीता व्याख्या विवाद', 138),
    ('youtube', 'आचार्य प्रशांत वेदों का विवाद', 139),
    ('youtube', 'आचार्य प्रशांत शिक्षाओं का खंडन', 140),
    ('youtube', 'आचार्य प्रशांत की बातों में विरोधाभास', 141),
    ('youtube', 'आचार्य प्रशांत शास्त्रीय ज्ञान', 142),
    ('youtube', 'आचार्य प्रशांत की व्याख्या सही है', 143),

    -- ========================================================
    -- HINGLISH: ROMAN HINDI
    -- ========================================================

    ('youtube', 'Acharya Prashant ka pardafash', 150),
    ('youtube', 'Acharya Prashant ki asliyat', 151),
    ('youtube', 'Acharya Prashant ka sach', 152),
    ('youtube', 'Acharya Prashant fake guru', 153),
    ('youtube', 'Acharya Prashant fraud', 154),
    ('youtube', 'Acharya Prashant scam exposed', 155),
    ('youtube', 'Acharya Prashant ka scam', 156),
    ('youtube', 'Acharya Prashant ki pol khuli', 157),
    ('youtube', 'Acharya Prashant ka kala sach', 158),
    ('youtube', 'Acharya Prashant dhongi guru', 159),
    ('youtube', 'Acharya Prashant pakhand', 160),
    ('youtube', 'Acharya Prashant brainwashing', 161),
    ('youtube', 'Acharya Prashant cult leader', 162),
    ('youtube', 'Acharya Prashant fees controversy', 163),
    ('youtube', 'Acharya Prashant Gita controversy', 164),
    ('youtube', 'Acharya Prashant Shruti Smriti', 165),
    ('youtube', 'Acharya Prashant ki sachchai', 166),
    ('youtube', 'Acharya Prashant ka asli chehra', 167),
    ('youtube', 'Acharya Prashant ke khilaf', 168),
    ('youtube', 'Acharya Prashant ka khulasa', 169),

    -- ========================================================
    -- MALAYALAM
    -- ========================================================

    ('youtube', 'ആചാര്യ പ്രശാന്ത് വിവാദം', 170),
    ('youtube', 'ആചാര്യ പ്രശാന്തിന്റെ സത്യം', 171),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് വിമർശനം', 172),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് ആരോപണം', 173),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് വെളിപ്പെടുത്തൽ', 174),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് തട്ടിപ്പ്', 175),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് വ്യാജ ഗുരു', 176),

    -- ========================================================
    -- HASHTAGS: ENGLISH
    -- ========================================================

    ('youtube', '#AcharyaPrashant', 200),
    ('youtube', '#AcharyaPrashantExposed', 201),
    ('youtube', '#AcharyaPrashantScam', 202),
    ('youtube', '#AcharyaPrashantControversy', 203),
    ('youtube', '#APExposed', 204),
    ('youtube', '#APScam', 205),
    ('youtube', '#FakeGuru', 206),
    ('youtube', '#ScamGuru', 207),
    ('youtube', '#GuruControversy', 208),
    ('youtube', '#GitaControversy', 209),
    ('youtube', '#SandeepMaheshwari', 210),
    ('youtube', '#ShrutiVsSmriti', 211),
    ('youtube', '#CultPsychology', 212),
    ('youtube', '#SpiritualityExposed', 213),

    -- ========================================================
    -- HASHTAGS: HINDI
    -- ========================================================

    ('youtube', '#आचार्यप्रशांत', 220),
    ('youtube', '#आचार्यप्रशांतसच', 221),
    ('youtube', '#आचार्यप्रशांतविवाद', 222),
    ('youtube', '#आचार्यप्रशांतस्कैम', 223),
    ('youtube', '#फर्जीगुरु', 224),
    ('youtube', '#नकलीगुरु', 225),
    ('youtube', '#गुरुकापर्दाफाश', 226),
    ('youtube', '#आध्यात्मिकताविवाद', 227),
    ('youtube', '#गीता_विवाद', 228),
    ('youtube', '#पर्दाफाश', 229),

    -- ========================================================
    -- NAME / SPELLING VARIANTS
    -- ========================================================

    ('youtube', 'Acharya Parshant', 250),
    ('youtube', 'Aacharya Prashant', 251),
    ('youtube', 'Acharya Prashanth', 252),
    ('youtube', 'Acharya Prashant Ji', 253),
    ('youtube', '"Acharya AP"', 254),
    ('youtube', 'AP Guru', 255),
    ('youtube', 'AP Exposed', 256),
    ('youtube', 'AP Scam', 257),
    ('youtube', 'आचार्य प्रशांत', 258),
    ('youtube', 'आचार्य प्रशान्त', 259),
    ('youtube', 'आचार्य परशांत', 260),
    ('youtube', 'आचार्य प्रशांत जी', 261),
    ('youtube', 'ആചാര്യ പ്രശാന്ത്', 262),

    -- Instagram discovery

    ('instagram', 'Acharya Parshant', 270),
    ('instagram', 'Aacharya Prashant', 271),
    ('instagram', 'AP Exposed', 272),
    ('instagram', 'आचार्य प्रशांत', 273),
    ('instagram', 'आचार्य प्रशांत विवाद', 274),

    -- ========================================================
    -- END OF DISCOVERY PATTERNS
    -- ========================================================

    ('youtube', 'Acharya Prashant public criticism', 280),
    ('youtube', 'Acharya Prashant review analysis', 281),
    ('youtube', 'Acharya Prashant debate response', 282)

) AS q(platform, query_text, priority)

WHERE t.slug = 'acharya-prashant'

ON CONFLICT (target_id, platform, query_text)
DO NOTHING;


-- ============================================================
-- 2. TARGET ALIAS EXPANSION
-- ============================================================

UPDATE public.targets
SET aliases = (
    SELECT ARRAY_AGG(DISTINCT alias ORDER BY alias)
    FROM UNNEST(
        COALESCE(aliases, ARRAY[]::text[])
        ||
        ARRAY[
            -- English variants
            'Acharya Parshant',
            'Aacharya Prashant',
            'Acharya Prashanth',
            'Acharya Prashant Ji',
            'Acharya AP',
            'AP Guru',
            'AP Exposed',
            'AP Scam',

            -- Hindi variants
            'आचार्य प्रशांत',
            'आचार्य प्रशान्त',
            'आचार्य परशांत',
            'आचार्य प्रशांत जी',

            -- Malayalam variants
            'ആചാര്യ പ്രശാന്ത്',
            'ആചാര്യ പ്രശാന്ത് വിവാദം'
        ]::text[]
    ) AS alias
)
WHERE slug = 'acharya-prashant';


-- ============================================================
-- 3. VALIDATION
-- ============================================================

-- Check target and alias count.

SELECT
    slug,
    CARDINALITY(aliases) AS alias_count,
    aliases
FROM public.targets
WHERE slug = 'acharya-prashant';


-- Check discovery query count by platform.

SELECT
    t.slug,
    sq.platform,
    COUNT(*) AS enabled_query_count,
    MIN(sq.priority) AS min_priority,
    MAX(sq.priority) AS max_priority
FROM public.search_queries sq
JOIN public.targets t
    ON t.id = sq.target_id
WHERE t.slug = 'acharya-prashant'
  AND sq.is_enabled = TRUE
GROUP BY t.slug, sq.platform
ORDER BY sq.platform;


-- ============================================================
-- END: 0010_detection_patterns.sql
-- ============================================================

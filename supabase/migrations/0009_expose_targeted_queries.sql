
-- 0009_expose_targeted_queries.sql
--
-- Targeted discovery for Acharya Prashant-related content:
--   1. Exposé / controversy discussions
--   2. Allegations and potentially defamatory claims
--   3. Fake guru / cult / scam / pseudo-expertise terminology
--   4. Named critics and public debates
--   5. Scripture and philosophical disagreements
--   6. Hindi, Hinglish and Malayalam discovery
--   7. Hashtag and spelling variations
--
-- Search patterns only. Their presence does not establish
-- the truth of any allegation.
--
-- Additive and idempotent; safe to re-run.


-- ============================================================
-- TARGETED SEARCH QUERIES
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
    -- 1. ENGLISH: EXPOSE / ALLEGATIONS
    -- ========================================================

    ('youtube', '"Acharya Prashant" exposed', 21),
    ('youtube', '"Acharya Prashant" fake guru', 22),
    ('youtube', '"Acharya Prashant" cult', 23),
    ('youtube', '"Acharya Prashant" scam OR fraud OR fees', 24),
    ('youtube', '"Acharya Prashant" pseudo OR "self-proclaimed"', 25),
    ('youtube', '"Acharya Prashant" "red flags"', 26),
    ('youtube', '"Acharya Prashant" "case study" OR psychology', 27),
    ('youtube', '"Acharya Prashant" Shruti Smriti OR Shankaracharya', 28),
    ('youtube', '"Acharya Prashant" Sandeep Maheshwari', 29),
    ('youtube', '"Acharya Prashant" Wasil Choudhary', 30),
    ('youtube', '"Acharya Prashant" criticism OR rebuttal OR review', 31),
    ('youtube', '"Acharya Prashant" exposed "fake guru"', 32),

    -- Additional English allegation terminology

    ('youtube', '"Acharya Prashant" fraud allegations', 36),
    ('youtube', '"Acharya Prashant" "cult psychology"', 37),
    ('youtube', '"Acharya Prashant" brainwashing', 38),
    ('youtube', '"Acharya Prashant" manipulation', 39),
    ('youtube', '"Acharya Prashant" hypocrisy', 40),
    ('youtube', '"Acharya Prashant" liar OR lying', 41),
    ('youtube', '"Acharya Prashant" "false teachings"', 42),
    ('youtube', '"Acharya Prashant" "pseudo expertise"', 43),
    ('youtube', '"Acharya Prashant" "Gita session" cult', 44),
    ('youtube', '"Acharya Prashant" "guru business"', 45),
    ('youtube', '"Acharya Prashant" "fees exposed"', 46),
    ('youtube', '"Acharya Prashant" "donation controversy"', 47),
    ('youtube', '"Acharya Prashant" "truth vs claims"', 48),
    ('youtube', '"Acharya Prashant" "contradictions exposed"', 49),

    -- ========================================================
    -- 2. HINDI: DEVANAGARI
    -- ========================================================

    ('youtube', '"आचार्य प्रशांत" फर्जी OR ढोंगी OR पाखंडी', 33),
    ('youtube', '"आचार्य प्रशांत" एक्सपोज़ OR धोखा', 34),
    ('youtube', 'आचार्य प्रशांत विवाद', 35),

    -- Exposé / controversy

    ('youtube', 'आचार्य प्रशांत का पर्दाफाश', 50),
    ('youtube', 'आचार्य प्रशांत की असलियत', 51),
    ('youtube', 'आचार्य प्रशांत का असली चेहरा', 52),
    ('youtube', 'आचार्य प्रशांत की पोल खोल', 53),
    ('youtube', 'आचार्य प्रशांत बेनकाब', 54),
    ('youtube', 'आचार्य प्रशांत की सच्चाई', 55),
    ('youtube', 'आचार्य प्रशांत पर सवाल', 56),
    ('youtube', 'आचार्य प्रशांत का खुलासा', 57),
    ('youtube', 'आचार्य प्रशांत की आलोचना', 58),
    ('youtube', 'आचार्य प्रशांत का खंडन', 59),

    -- Financial allegations

    ('youtube', 'आचार्य प्रशांत स्कैम', 60),
    ('youtube', 'आचार्य प्रशांत फ्रॉड', 61),
    ('youtube', 'आचार्य प्रशांत धोखाधड़ी', 62),
    ('youtube', 'आचार्य प्रशांत फीस विवाद', 63),
    ('youtube', 'आचार्य प्रशांत डोनेशन विवाद', 64),
    ('youtube', 'आचार्य प्रशांत पैसों का मामला', 65),

    -- Guru / credibility allegations

    ('youtube', 'आचार्य प्रशांत फर्जी गुरु', 66),
    ('youtube', 'आचार्य प्रशांत नकली गुरु', 67),
    ('youtube', 'आचार्य प्रशांत ढोंगी गुरु', 68),
    ('youtube', 'आचार्य प्रशांत पाखंडी गुरु', 69),
    ('youtube', 'आचार्य प्रशांत स्वयंभू आचार्य', 70),
    ('youtube', 'आचार्य प्रशांत झूठे दावे', 71),

    -- Cult / psychology

    ('youtube', 'आचार्य प्रशांत कल्ट', 72),
    ('youtube', 'आचार्य प्रशांत कल्ट लीडर', 73),
    ('youtube', 'आचार्य प्रशांत ब्रेनवॉश', 74),
    ('youtube', 'आचार्य प्रशांत मानसिक नियंत्रण', 75),
    ('youtube', 'आचार्य प्रशांत मनोवैज्ञानिक हेरफेर', 76),
    ('youtube', 'आचार्य प्रशांत अंधभक्ति', 77),

    -- Scripture / philosophical debates

    ('youtube', 'आचार्य प्रशांत श्रुति स्मृति विवाद', 78),
    ('youtube', 'आचार्य प्रशांत शंकराचार्य विवाद', 79),
    ('youtube', 'आचार्य प्रशांत गीता व्याख्या', 80),
    ('youtube', 'आचार्य प्रशांत वेदांत विवाद', 81),
    ('youtube', 'आचार्य प्रशांत शास्त्रार्थ', 82),
    ('youtube', 'आचार्य प्रशांत शिक्षाओं का खंडन', 83),

    -- ========================================================
    -- 3. HINGLISH: ROMAN HINDI
    -- ========================================================

    ('youtube', 'Acharya Prashant ka expose', 90),
    ('youtube', 'Acharya Prashant ka pardafash', 91),
    ('youtube', 'Acharya Prashant ki asliyat', 92),
    ('youtube', 'Acharya Prashant ki pol khol', 93),
    ('youtube', 'Acharya Prashant fake guru', 94),
    ('youtube', 'Acharya Prashant dhongi guru', 95),
    ('youtube', 'Acharya Prashant pakhand', 96),
    ('youtube', 'Acharya Prashant scam', 97),
    ('youtube', 'Acharya Prashant fraud', 98),
    ('youtube', 'Acharya Prashant cult', 99),
    ('youtube', 'Acharya Prashant brainwash', 100),
    ('youtube', 'Acharya Prashant fees controversy', 101),
    ('youtube', 'Acharya Prashant Shruti Smriti debate', 102),
    ('youtube', 'Acharya Prashant Shankaracharya debate', 103),
    ('youtube', 'Acharya Prashant ki sachchai', 104),
    ('youtube', 'Acharya Prashant ka asli chehra', 105),
    ('youtube', 'Acharya Prashant ke khilaf', 106),
    ('youtube', 'Acharya Prashant par aarop', 107),
    ('youtube', 'Acharya Prashant ka khulasa', 108),

    -- ========================================================
    -- 4. MALAYALAM
    -- ========================================================

    ('youtube', 'ആചാര്യ പ്രശാന്ത് വിവാദം', 110),
    ('youtube', 'ആചാര്യ പ്രശാന്തിന്റെ സത്യം', 111),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് വിമർശനം', 112),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് ആരോപണം', 113),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് വെളിപ്പെടുത്തൽ', 114),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് തട്ടിപ്പ്', 115),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് വ്യാജ ഗുരു', 116),
    ('youtube', 'ആചാര്യ പ്രശാന്ത് ഗീത വിവാദം', 117),

    -- ========================================================
    -- 5. NAMED CRITICS / PUBLIC DISCUSSIONS
    -- ========================================================

    ('youtube', '"Acharya Prashant" "Sandeep Maheshwari"', 120),
    ('youtube', '"Acharya Prashant" "Wasil Choudhary"', 121),
    ('youtube', '"Acharya Prashant" debate response', 122),
    ('youtube', '"Acharya Prashant" rebuttal video', 123),
    ('youtube', '"Acharya Prashant" public debate', 124),
    ('youtube', '"Acharya Prashant" criticism analysis', 125),
    ('youtube', '"Acharya Prashant" counter arguments', 126),

    -- ========================================================
    -- 6. HASHTAGS
    -- ========================================================

    ('youtube', '#AcharyaPrashant', 130),
    ('youtube', '#AcharyaPrashantExposed', 131),
    ('youtube', '#AcharyaPrashantScam', 132),
    ('youtube', '#AcharyaPrashantControversy', 133),
    ('youtube', '#APExposed', 134),
    ('youtube', '#APScam', 135),
    ('youtube', '#FakeGuru', 136),
    ('youtube', '#ScamGuru', 137),
    ('youtube', '#CultPsychology', 138),
    ('youtube', '#ShrutiVsSmriti', 139),
    ('youtube', '#GitaControversy', 140),

    ('youtube', '#आचार्यप्रशांत', 141),
    ('youtube', '#आचार्यप्रशांतसच', 142),
    ('youtube', '#फर्जीगुरु', 143),
    ('youtube', '#गुरुकापर्दाफाश', 144),

    -- ========================================================
    -- 7. INSTAGRAM DISCOVERY
    -- ========================================================

    ('instagram', 'Acharya Prashant exposed', 150),
    ('instagram', 'Acharya Prashant fake guru', 151),
    ('instagram', 'Acharya Prashant controversy', 152),
    ('instagram', 'Acharya Prashant scam', 153),
    ('instagram', 'Acharya Prashant cult', 154),
    ('instagram', 'Acharya Prashant Sandeep Maheshwari', 155),
    ('instagram', 'आचार्य प्रशांत विवाद', 156),
    ('instagram', 'आचार्य प्रशांत पर्दाफाश', 157),
    ('instagram', '#AcharyaPrashantExposed', 158),

    -- ========================================================
    -- 8. NEUTRAL CRITICAL DISCUSSION
    -- ========================================================

    ('youtube', 'Acharya Prashant review', 160),
    ('youtube', 'Acharya Prashant criticism', 161),
    ('youtube', 'Acharya Prashant fact check', 162),
    ('youtube', 'Acharya Prashant teachings analysis', 163),
    ('youtube', 'Acharya Prashant public response', 164),
    ('youtube', 'Acharya Prashant philosophical debate', 165)

) AS q(platform, query_text, priority)

WHERE t.slug = 'acharya-prashant'

ON CONFLICT (target_id, platform, query_text)
DO NOTHING;


-- ============================================================
-- 9. VALIDATION
-- ============================================================

SELECT
    t.slug,
    sq.platform,
    COUNT(*) AS total_queries,
    COUNT(*) FILTER (
        WHERE sq.is_enabled = TRUE
    ) AS enabled_queries,
    MIN(sq.priority) AS minimum_priority,
    MAX(sq.priority) AS maximum_priority
FROM public.search_queries sq
JOIN public.targets t
    ON t.id = sq.target_id
WHERE t.slug = 'acharya-prashant'
GROUP BY t.slug, sq.platform
ORDER BY sq.platform;


-- ============================================================
-- END OF MIGRATION
-- ============================================================

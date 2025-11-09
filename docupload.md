# Product Requirements Document (PRD): AI-Powered Summary & Document Chatbot for StudyZoom




## 1. Introduction




### 1.1 Purpose




This PRD defines the requirements for the AI-Powered Summary & Document Chatbot feature in StudyZoom, an AI-powered academic support platform. The feature generates summaries, key points, and a document-specific chatbot for uploaded study materials, integrating with the existing document library, Supabase backend, and OpenAI API to enhance student productivity and understanding.




### 1.2 Scope




- **In-Scope**:
- Generating AI summaries (title, multi-paragraph summary, 5–10 key points).
- Providing a document-specific chatbot without suggested prompts.
- TurboAI-style UI dashboard (summary/tools on left, chatbot on right).
- Supabase integration for caching and metadata storage.
- Error handling
- Manual summary regeneration
- ROBUST Document parsing for ANY file or file size: OCR for PDFs/images/PPT, native text for text files.
- **Out-of-Scope**:
- Billing/paid user role implementation (to be added later dont worry about it now).
- Other StudyZoom features (e.g., flashcards, quizzes, podcast generator).








## 2. Goals and Objectives




- **Goal**: Enable students to quickly understand and interact with uploaded study materials through AI-generated summaries and a context-aware chatbot.
- **Objectives**:
- Generate summaries and key points within 5 seconds for 95% of documents using existing parsed text.
- Provide accurate, document-specific chatbot responses within 3 seconds.
- Ensure seamless integration with existing document library, Supabase backend, and parsing functionality.
- Deliver a responsive, student-friendly UI with minimal clicks.




## 4. Functional Requirements




### 4.1 Document Parsing (F1)




- **Description**: Parse uploaded documents to extract text for AI processing.
- **Status**: MUST BE Implemented in a scalable manner and SMOOTHLY integrated to work in our saas/codebase (OCR for PDFs/images/PPT, native text for text OR text based PDF files).
- **Details**: Parsed text is stored in Supabase `documents` table (`parsed_text` column).
PDFs: Use Google Cloud Vision API for OCR to extract text from scanned or image-based PDFs; attempt native text extraction (e.g., pdf2txt or pdf.js) for text-based PDFs first.
Text files: Use native text extraction (e.g., direct file reading).
Images/PPT or images based pdf's: Use Google Cloud Vision API for OCR.
PDFs:










Attempt native text extraction using for example: pdf2txt or pdf.js , etc for text-based PDFs. (i need you to choose whatever library or tool you want depending on the context of my current codebase/implementation)






Fallback to Google Cloud Vision API for OCR on scanned or image-based PDFs.






Text Files: Use native text extraction






Images/PPT or image based psf's: Use Google Cloud Vision API for OCR.














- **Acceptance Criteria** (Verified):
- 95% of text-based PDFs and text files parsed without errors.
- OCR extracts text from clear scanned PDFs/images in 90% of cases.
- User notified of parsing failures.
Scalability supports 10,000+ documents daily without performance degradation.








### 4.2 AI Summary Generation (F2)




- **Description**: Generate a summary (title, multi-paragraph text, 5–10 key points) on first document open.
- **Details**:
- Extract title from filename or metadata.
- Use OpenAI API to generate summary (2–3 paragraphs) and key points (5–10 bullets) from parsed text.
- Cache results in Supabase `documents` table (`title`, `summary`, `key_points` columns).
- Load cached data on subsequent opens.
- **Acceptance Criteria**:
- Summary generated within 5 seconds for typical documents.
- Title reflects document content accurately.
- Summary includes 2–3 paragraphs; key points list 5–10 items.
- Cached data loads instantly on reopen.
- the OCR or whatever phrasing is robust and able to phrase ANY document IN ANY size, even if its 100+ pages long, with images.




### 4.3 Document-Specific Chatbot (F3)




- **Description**: Provide a chatbot tied to the parsed document content.
- **Details**:(from F1).
- Use OpenAI API with a high-unlimited context window.
- UI: Right sidebar, dark-themed bubble layout with input field (no suggested prompts).
- **Acceptance Criteria**:
- Chatbot responds to document-related queries because it has the context of the file the user uploaded. But it should also have the ability to answer questions outside of the file that the user uploaded.
- Responses generated within 3 seconds.
- UI displays input field clearly in a dark-themed bubble layout.




### 4.4 Document Dashboard UI (F4)




- **Description**: Display a TurboAI-style dashboard for each document.
- **Details**:
- Left (2/3): Title, tool buttons (Flashcards, Quiz, etc.), summary, key points.
- Right (1/3): Chatbot with input field (no suggested prompts).
- Responsive, student-friendly design using existing React framework.
- **Acceptance Criteria**:
- Dashboard renders correctly on desktop and mobile.
- Tool buttons are clickable and visually distinct.
- Chatbot UI matches dark theme with clear bubble layout.




### 4.5 Error Handling (F5)




- **Description**: Handle AI and API failures with user notifications.
- **Details**:
- Notify users of OpenAI API failures (e.g., “Unable to generate summary; please try again”).
- Implement retry logic for API failures (max 3 retries).
- **Acceptance Criteria**:
- Users receive clear, non-technical error messages.
- API retries succeed in 90% of transient failure cases.




### 4.6 Supabase Integration (F6)




- **Description**: Store and retrieve document metadata, parsed text, summaries, and key points.
- **Details**:
- `documents` table schema: `doc_id` (UUID), `user_id` (UUID), `title` (text), `summary` (text), `key_points` (JSON), `parsed_text` (text).
- Ensure data is tied to user ID for security.
- Optimize storage for scalability (e.g., compression, cleanup policies).
- **Acceptance Criteria**:
- Metadata stored/retrieved correctly for all documents.
- Only authenticated users access their documents.
- Storage handles 1000+ documents per user without performance degradation.




## 5. Non-Functional Requirements




- **Performance**: Summary generation and caching within 5 seconds; chatbot responses within 3 seconds.
- **Scalability**: Supabase storage optimized for large volumes of cached data.
- **Usability**: Responsive, student-friendly UI with minimal clicks.
- **Security**: Document data tied to user ID; accessible only to authenticated users.
- **Error Handling**: Clear notifications for AI/API failures; retry logic for API calls.




## 6. Success Metrics




- **User Engagement**: 90% of users interact with the summary or chatbot within 1 minute of opening a document.
- **Performance**: 95% of summaries generated within 5 seconds; 95% of chatbot responses within 3 seconds.
- **Accuracy**: 90% of summaries and chatbot responses are accurate based on parsed text.
- **User Satisfaction**: Achieve a 4.5/5 average rating for the feature in user feedback surveys.




## 7. Assumptions




- Existing Supabase setup includes `users` and `documents` tables with necessary permissions.
- React-based UI framework from the homepage can be extended to the dashboard.




## 8. Dependencies




- **External**: OpenAI API.
- **Internal**: Existing Supabase backend (auth, database, file storage), React-based UI framework, implemented parsing functionality.




## 9. Risks and Mitigations




- **Risk**: OpenAI API latency or failures.
- **Mitigation**: Use retry logic (max 3 retries); cache results to reduce API calls.
- **Risk**: Supabase storage scalability for large documents.
- **Mitigation**: Implement compression and cleanup policies for cached data.
- **Risk**: Chatbot misinterpreting user queries due to lack of suggested prompts.
- **Mitigation**: Ensure clear UI instructions for chatbot
Risk: OCR parsing errors for low-quality PDFs/images.
Mitigation: Use Google Cloud Vision API for high accuracy; implement fallback native text extraction; notify users of failures.
Risk: OpenAI/Google Cloud Vision API latency or failures.
Mitigation: Use retry logic (max 3 retries); cache results to reduce API calls.
sage; monitor user feedback for improvements.




## 10. Timeline and Milestones




- **Week 1**: Set up Supabase `documents` table for summaries and key points (F6).
- **Week 2**: Implement AI summary generation and caching (F2).
- **Week 3**: Develop document-specific chatbot without suggested prompts (F3).
- **Week 4**: Build and test dashboard UI (F4).
- **Week 5**: Add error handling and finalize integration (F5, F6).
- **Week 6**: User testing and iteration.




## 11. Future Considerations




- Manual summary regeneration option.
- Reintroduce suggested prompts based on user feedback.
- Integration with other StudyZoom tools (e.g., flashcards, quizzes).
- Billing and paid user role implementation.




DO NOT CAUSE ANY TS AND LINT ERRORS. EVERY CHANGE IN CODE, YOU MUST DO A LINT AND TS ERROR CHECK.  NO NOT DISRUPT OR CHANGE ANY OTHER FUNCTIONALITY SUCH AS AUTH OR DOC UPLOAD OR ETC.


ALSO VERY IMPORTANT SO LISTEN UP: this saas is supposed to be SCALIBLE. this means that 1000+ people are going to be using my saas at the same time. so i need this implementation to be robust for that to happen and be possible.


You MUST use the context7 MCP for latest documentation.




also for the env variables, i want to ONLY use GOOGLE_CLOUD_VISION_API_KEY=AIzaSyCtNXMTOBAYHNyyUaupPJ8TF_X4EoOCI-c




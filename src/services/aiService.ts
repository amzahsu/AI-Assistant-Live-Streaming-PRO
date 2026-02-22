import { GoogleGenAI } from "@google/genai";

export const incrementUserComment = async (username: string) => {
  const response = await fetch('/api/user/increment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
  return response.json();
};

export const getUserData = async (username: string) => {
  const response = await fetch(`/api/user/${username}`);
  return response.json();
};

export const generateAIResponse = async (
  apiKey: string,
  systemInstruction: string,
  userMessage: string,
  username: string,
  commentCount: number
) => {
  const genAI = new GoogleGenAI({ apiKey });
  const model = "gemini-3-flash-preview";
  
  const prompt = `User ${username} (this is their ${commentCount} time commenting) says: "${userMessage}"`;
  
  const response = await genAI.models.generateContent({
    model,
    contents: prompt,
    config: {
      systemInstruction,
      temperature: 0.8,
    },
  });
  
  return response.text;
};

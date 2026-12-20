import "dotenv/config"


const getEnvValue= (key:string) =>{
    const value = process.env[key]
    return value;
}


export const getGeminiKey = () => {
    const values = {
        gemini_api_key: getEnvValue('GEMINI_API_KEY'),
        gemini_model: getEnvValue('GEMINI_AI_MODEL')
    }

    return values;
}

export const env = {
    mongo_user: process.env.DB_USER
}

/**
 * Server-side ImgBB credentials. This key must never be exposed to the
 * browser (no NEXT_PUBLIC_ prefix) or returned in an API response.
 */
export const getImgbbApiKey = (): string | null => {
    const value = getEnvValue('IMGBB_API_KEY')?.trim();
    return value ? value : null;
}
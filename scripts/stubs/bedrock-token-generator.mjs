// ZP-17：@aws/bedrock-token-generator 会沿 AWS 凭据链读 ~/.aws、执行 credential_process、访问实例元数据与 SSO 端点，发行版不使用 Bedrock。
// 打包时以本桩替换；任何调用都失败关闭。
export function getTokenProvider() {
  throw new Error("@aws/bedrock-token-generator is not available in Kimi Work Legal (ZP-17)");
}
